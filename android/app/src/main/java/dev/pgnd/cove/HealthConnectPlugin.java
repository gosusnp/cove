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

    @PluginMethod
    public void isAvailable(PluginCall call) {
        int status = HealthConnectClient.getSdkStatus(
                getContext(), "com.google.android.apps.healthdata");
        JSObject result = new JSObject();
        result.put("available", status == HealthConnectClient.SDK_AVAILABLE);
        call.resolve(result);
    }

    @PluginMethod
    public void requestPermission(PluginCall call) {
        saveCall(call);
        java.util.Set<String> permissions = Collections.singleton(WRITE_EXERCISE);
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
        boolean granted = grantedSet.contains(WRITE_EXERCISE);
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

    private interface SuspendCall {
        Object invoke(Continuation<Object> cont);
    }

    // Bridges a Kotlin suspend function to a PluginCall: resolves on success, rejects on failure.
    private void runSuspend(PluginCall call, SuspendCall fn) {
        Continuation<Object> cont = new Continuation<Object>() {
            @Override
            public CoroutineContext getContext() {
                return EmptyCoroutineContext.INSTANCE;
            }

            @Override
            public void resumeWith(Object result) {
                settle(call, result);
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
            settle(call, immediate);
        }
    }

    private void settle(PluginCall call, Object result) {
        try {
            ResultKt.throwOnFailure(result);
            call.resolve();
        } catch (Throwable t) {
            call.reject(t.getMessage() == null ? "health connect error" : t.getMessage());
        }
    }
}
