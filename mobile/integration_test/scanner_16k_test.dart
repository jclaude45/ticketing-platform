import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:mobile_scanner/mobile_scanner.dart';
import 'package:ticketing_scanner/main.dart' as app;

/// After forcing ML Kit 17.3.0 and CameraX 1.4.2 (16 KB pages): the camera preview runs, and ML Kit
/// decodes a ticket's QR from an image. On an emulator, against a local backend (adb reverse 3001):
///   flutter test integration_test/scanner_16k_test.dart --dart-define=API_URL=http://localhost:3001/api/v1 \
///     --dart-define=CTRL_EMAIL=… --dart-define=CTRL_PASSWORD=… --dart-define=EVENT_NAME=… \
///     --dart-define=TICKET_QR=… --dart-define=QR_PNG_B64=…
void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();
  const email = String.fromEnvironment('CTRL_EMAIL');
  const password = String.fromEnvironment('CTRL_PASSWORD');
  const eventName = String.fromEnvironment('EVENT_NAME');
  const qr = String.fromEnvironment('TICKET_QR');
  const png = String.fromEnvironment('QR_PNG_B64');

  Future<void> shot(String name) async {
    try {
      final c = HttpClient();
      await (await c.getUrl(Uri.parse('http://127.0.0.1:8766/shot?name=$name'))).close();
      c.close();
    } catch (_) {}
  }

  Future<void> settle(WidgetTester t, [int seconds = 3]) async {
    for (var i = 0; i < seconds * 4; i++) {
      await t.pump(const Duration(milliseconds: 250));
    }
  }

  Future<void> tapText(WidgetTester t, String text) async {
    await t.tap(find.text(text).first);
    await settle(t, 2);
  }

  testWidgets('camera preview, then ML Kit decodes a ticket QR', (t) async {
    app.main();
    await settle(t, 6);
    while (find.text('Suivant').evaluate().isNotEmpty) {
      await tapText(t, 'Suivant');
    }
    if (find.text('Commencez').evaluate().isNotEmpty) await tapText(t, 'Commencez');
    if (find.byType(TextField).evaluate().isEmpty && find.text('Connexion').evaluate().isNotEmpty) {
      await tapText(t, 'Connexion');
    }
    if (find.byType(TextField).evaluate().isNotEmpty) {
      await t.enterText(find.byType(TextField).at(0), email);
      await t.enterText(find.byType(TextField).at(1), password);
      await tapText(t, 'Connexion');
      await settle(t, 8);
    }
    await tapText(t, 'Événement');
    await t.tap(find.textContaining(eventName).last);
    await settle(t, 2);
    await tapText(t, 'Commencer');
    await settle(t, 6);
    // Scanner tab: « Commencer » opens the live camera (CameraX)
    await tapText(t, 'Commencer');
    await settle(t, 10);
    await shot('16k-camera');
    expect(find.text('Placez le QR code dans le cadre'), findsOneWidget);

    // ML Kit (libbarhopper) reads the ticket's QR from an image
    final file = File('${Directory.systemTemp.path}/ticket-qr.png')..writeAsBytesSync(base64Decode(png));
    final controller = MobileScannerController();
    final first = controller.barcodes.first.timeout(const Duration(seconds: 15));
    final found = await controller.analyzeImage(file.path);
    expect(found, isTrue);
    final capture = await first;
    expect(capture.barcodes.first.rawValue, qr);
    controller.dispose();
  });
}
