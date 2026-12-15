package com.paauk.tipitakapalireader

import com.antonkarpenko.ffmpegkit.FFmpegKit
import com.antonkarpenko.ffmpegkit.ReturnCode
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity: FlutterActivity() {
    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "tpr/reading_clip")
            .setMethodCallHandler { call, result ->
                if (call.method != "encode") {
                    result.notImplemented()
                    return@setMethodCallHandler
                }
                val args = requireNotNull(call.arguments<List<String>>()).toTypedArray()
                FFmpegKit.executeWithArgumentsAsync(args) { session ->
                    if (ReturnCode.isSuccess(session.returnCode)) {
                        result.success(null)
                    } else {
                        result.error("encoder", "Could not encode MP4 on this device.", null)
                    }
                }
            }
    }
}
