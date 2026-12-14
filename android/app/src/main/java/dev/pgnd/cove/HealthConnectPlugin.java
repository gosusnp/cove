/*
 * Copyright (c) 2026 Jimmy Ma
 * SPDX-License-Identifier: Elastic-2.0
 */

package dev.pgnd.cove;

import android.content.Intent;
import android.content.pm.PackageManager;
import androidx.activity.result.ActivityResult;
import androidx.health.connect.client.HealthConnectClient;
import androidx.health.connect.client.PermissionController;
import androidx.health.connect.client.records.ExerciseSessionRecord;
import androidx.health.connect.client.records.Record;
import androidx.health.connect.client.records.metadata.Metadata;
import androidx.health.connect.client.request.ReadRecordsRequest;
import androidx.health.connect.client.response.ReadRecordsResponse;
import androidx.health.connect.client.time.TimeRangeFilter;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.JSArray;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import kotlin.ResultKt;
import kotlin.coroutines.Continuation;
import kotlin.coroutines.CoroutineContext;
import kotlin.coroutines.EmptyCoroutineContext;
import kotlin.coroutines.intrinsics.IntrinsicsKt;
import kotlin.jvm.internal.Reflection;
import org.json.JSONObject;

@CapacitorPlugin(name = "HealthConnect")
public class HealthConnectPlugin extends Plugin {

    // Permission string for writing exercise sessions to Health Connect.
    private static final String WRITE_EXERCISE = "android.permission.health.WRITE_EXERCISE";
    // Permission string for reading exercise sessions from Health Connect.
    private static final String READ_EXERCISE = "android.permission.health.READ_EXERCISE";
    private static final int READ_PAGE_SIZE = 1000;

    @PluginMethod
    public void isAvailable(PluginCall call) {
        int status = HealthConnectClient.getSdkStatus(
                getContext(), "com.google.android.apps.healthdata");
        JSObject result = new JSObject();
        result.put("available", status == HealthConnectClient.SDK_AVAILABLE);
        call.resolve(result);
    }

    private static String permissionFor(PluginCall call) {
        return "read".equals(call.getString("access")) ? READ_EXERCISE : WRITE_EXERCISE;
    }

    /** Requests one permission: access is "write" (default) or "read". */
    @PluginMethod
    public void requestPermission(PluginCall call) {
        saveCall(call);
        java.util.Set<String> permissions = Collections.singleton(permissionFor(call));
        android.content.Intent intent = PermissionController
                .createRequestPermissionResultContract()
                .createIntent(getContext(), permissions);
        startActivityForResult(call, intent, "handlePermissionResult");
    }

    @ActivityCallback
    private void handlePermissionResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        // Health Connect grants are not visible to checkSelfPermission; parse them
        // from the contract result instead.
        java.util.Set<String> grantedSet = PermissionController
                .createRequestPermissionResultContract()
                .parseResult(result.getResultCode(), result.getData());
        // Read the permission from the saved call, not instance state, which is lost if
        // Android recreates the plugin while the permission screen is open.
        boolean granted = grantedSet.contains(permissionFor(call));
        JSObject ret = new JSObject();
        ret.put("granted", granted);
        call.resolve(ret);
    }

    @PluginMethod
    public void openSettings(PluginCall call) {
        // Opens the Health Connect settings home where users can manage app permissions.
        Intent intent = new Intent("android.health.connect.action.HEALTH_HOME_SETTINGS");
        getActivity().startActivity(intent);
        call.resolve();
    }

    // Prefix of clientRecordId for records written by Cove; the suffix is the Cove session id.
    private static final String CLIENT_RECORD_PREFIX = "cove-";

    /**
     * Upserts exercise sessions. Each entry: { id, startTime, endTime, exerciseType, version }.
     * Times are ISO-8601 instants; version is the Cove updated_at in epoch millis, so an
     * edited session replaces the stored record and an unchanged one is a no-op.
     */
    @PluginMethod
    public void writeExerciseSessions(PluginCall call) {
        JSArray sessions = call.getArray("sessions");
        if (sessions == null) {
            call.reject("sessions is required");
            return;
        }
        List<Record> records = new ArrayList<>();
        try {
            for (int i = 0; i < sessions.length(); i++) {
                JSONObject s = sessions.getJSONObject(i);
                Instant start = Instant.parse(s.getString("startTime"));
                Instant end = Instant.parse(s.getString("endTime"));
                ZoneOffset startOffset = ZoneId.systemDefault().getRules().getOffset(start);
                ZoneOffset endOffset = ZoneId.systemDefault().getRules().getOffset(end);
                Metadata metadata = Metadata.manualEntry(
                        CLIENT_RECORD_PREFIX + s.getString("id"), s.getLong("version"));
                records.add(new ExerciseSessionRecord(
                        start, startOffset, end, endOffset, metadata, s.getInt("exerciseType")));
            }
        } catch (Exception e) {
            call.reject("invalid sessions: " + e.getMessage());
            return;
        }
        if (records.isEmpty()) {
            call.resolve();
            return;
        }
        HealthConnectClient client = HealthConnectClient.getOrCreate(getContext());
        runSuspend(call, cont -> client.insertRecords(records, cont));
    }

    /** Deletes records previously written by writeExerciseSessions, by Cove session id. */
    @PluginMethod
    public void deleteExerciseSessions(PluginCall call) {
        JSArray ids = call.getArray("ids");
        if (ids == null) {
            call.reject("ids is required");
            return;
        }
        List<String> clientIds = new ArrayList<>();
        try {
            for (int i = 0; i < ids.length(); i++) {
                clientIds.add(CLIENT_RECORD_PREFIX + ids.getString(i));
            }
        } catch (Exception e) {
            call.reject("invalid ids: " + e.getMessage());
            return;
        }
        if (clientIds.isEmpty()) {
            call.resolve();
            return;
        }
        HealthConnectClient client = HealthConnectClient.getOrCreate(getContext());
        runSuspend(call, cont -> client.deleteRecords(
                Reflection.getOrCreateKotlinClass(ExerciseSessionRecord.class),
                Collections.<String>emptyList(),
                clientIds,
                cont));
    }

    /**
     * Reads exercise sessions that started at or after startTime (ISO-8601 instant), across all
     * apps. Resolves { ownPackage, records: [{ id, clientRecordId, packageName, exerciseType,
     * startTime, endTime }] }. Raw Health Connect fields only; callers decide what to import.
     */
    @PluginMethod
    public void readExerciseSessions(PluginCall call) {
        String startTime = call.getString("startTime");
        if (startTime == null) {
            call.reject("startTime is required");
            return;
        }
        Instant start;
        try {
            start = Instant.parse(startTime);
        } catch (Exception e) {
            call.reject("invalid startTime: " + e.getMessage());
            return;
        }
        HealthConnectClient client = HealthConnectClient.getOrCreate(getContext());
        readPage(call, client, TimeRangeFilter.after(start), null, new JSArray());
    }

    // Reads one page and, while Health Connect reports another, chains the next read.
    private void readPage(PluginCall call, HealthConnectClient client, TimeRangeFilter range,
                          String pageToken, JSArray collected) {
        ReadRecordsRequest<ExerciseSessionRecord> request = new ReadRecordsRequest<>(
                Reflection.getOrCreateKotlinClass(ExerciseSessionRecord.class),
                range,
                Collections.emptySet(),
                true,
                READ_PAGE_SIZE,
                pageToken);
        runSuspend(call, cont -> client.readRecords(request, cont), result -> {
            @SuppressWarnings("unchecked")
            ReadRecordsResponse<ExerciseSessionRecord> page =
                    (ReadRecordsResponse<ExerciseSessionRecord>) result;
            for (ExerciseSessionRecord r : page.getRecords()) {
                JSObject o = new JSObject();
                o.put("id", r.getMetadata().getId());
                o.put("clientRecordId", r.getMetadata().getClientRecordId());
                o.put("packageName", r.getMetadata().getDataOrigin().getPackageName());
                o.put("exerciseType", r.getExerciseType());
                o.put("startTime", r.getStartTime().toString());
                o.put("endTime", r.getEndTime().toString());
                collected.put(o);
            }
            if (page.getPageToken() != null && !page.getRecords().isEmpty()) {
                readPage(call, client, range, page.getPageToken(), collected);
                return null;
            }
            JSObject ret = new JSObject();
            ret.put("ownPackage", getContext().getPackageName());
            ret.put("records", collected);
            return ret;
        });
    }

    private interface SuspendCall {
        Object invoke(Continuation<Object> cont);
    }

    // Turns a suspend function's result into the response; returning null leaves the call
    // unresolved because the mapper has started another asynchronous step that will settle it.
    private interface ResultMapper {
        JSObject map(Object result);
    }

    private void runSuspend(PluginCall call, SuspendCall fn) {
        runSuspend(call, fn, result -> new JSObject());
    }

    // Bridges a Kotlin suspend function to a PluginCall: resolves on success, rejects on failure.
    private void runSuspend(PluginCall call, SuspendCall fn, ResultMapper mapper) {
        Continuation<Object> cont = new Continuation<Object>() {
            @Override
            public CoroutineContext getContext() {
                return EmptyCoroutineContext.INSTANCE;
            }

            @Override
            public void resumeWith(Object result) {
                settle(call, result, mapper);
            }
        };
        Object immediate;
        try {
            immediate = fn.invoke(cont);
        } catch (Exception e) {
            call.reject(e.getMessage() == null ? "health connect error" : e.getMessage());
            return;
        }
        // A suspend function that completes without suspending returns its result directly
        // and never calls resumeWith.
        if (immediate != IntrinsicsKt.getCOROUTINE_SUSPENDED()) {
            settle(call, immediate, mapper);
        }
    }

    private void settle(PluginCall call, Object result, ResultMapper mapper) {
        try {
            ResultKt.throwOnFailure(result);
            JSObject ret = mapper.map(result);
            if (ret != null) call.resolve(ret);
        } catch (Throwable t) {
            call.reject(t.getMessage() == null ? "health connect error" : t.getMessage());
        }
    }
}
