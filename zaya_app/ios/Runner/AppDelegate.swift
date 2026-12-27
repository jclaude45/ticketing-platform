import Flutter
import GoogleMaps
import UIKit

@main
@objc class AppDelegate: FlutterAppDelegate, FlutterImplicitEngineDelegate {
  override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    // Google Maps key from ios/Flutter/Secrets.xcconfig (out of git), through Info.plist
    if let key = Bundle.main.object(forInfoDictionaryKey: "GMSApiKey") as? String, !key.isEmpty, !key.hasPrefix("$(") {
      GMSServices.provideAPIKey(key)
    }
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  func didInitializeImplicitFlutterEngine(_ engineBridge: FlutterImplicitEngineBridge) {
    GeneratedPluginRegistrant.register(with: engineBridge.pluginRegistry)
    // Tells Dart whether a Google Maps key is set: without one the SDK crashes, so the app
    // then shows the places as a list only
    if let registrar = engineBridge.pluginRegistry.registrar(forPlugin: "ZayaMapsKey") {
      let channel = FlutterMethodChannel(name: "zaya/maps", binaryMessenger: registrar.messenger())
      channel.setMethodCallHandler { call, result in
        let key = Bundle.main.object(forInfoDictionaryKey: "GMSApiKey") as? String ?? ""
        result(call.method == "hasKey" ? !key.isEmpty && !key.hasPrefix("$(") : FlutterMethodNotImplemented)
      }
    }
  }
}
