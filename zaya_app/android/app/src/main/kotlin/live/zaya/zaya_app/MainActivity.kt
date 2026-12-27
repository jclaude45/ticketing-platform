package live.zaya.zaya_app

import android.content.pm.PackageManager
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        // Tells Dart whether a Google Maps key is built in (android/local.properties →
        // manifest); without one « Lieux » shows the list only, as on iOS
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "zaya/maps").setMethodCallHandler { call, result ->
            if (call.method != "hasKey") return@setMethodCallHandler result.notImplemented()
            val key = try {
                packageManager.getApplicationInfo(packageName, PackageManager.GET_META_DATA)
                    .metaData?.getString("com.google.android.geo.API_KEY").orEmpty()
            } catch (e: Exception) {
                ""
            }
            result.success(key.isNotBlank())
        }
    }
}
