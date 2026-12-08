import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:ticketing_scanner/core/scanner/hardware_scanner.dart';
import 'package:ticketing_scanner/main.dart' as app;

/// The bib pickup desk of a race on a simulator, against a local backend:
///   flutter test integration_test/bib_desk_test.dart --dart-define=API_URL=http://localhost:3001/api/v1 \
///     --dart-define=CTRL_EMAIL=… --dart-define=CTRL_PASSWORD=… --dart-define=EVENT_NAME=… --dart-define=BIB_QR=…
/// A helper on localhost:8766 takes the simulator's screenshots (/shot?name=…), when it runs.
void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();
  const email = String.fromEnvironment('CTRL_EMAIL');
  const password = String.fromEnvironment('CTRL_PASSWORD');
  const eventName = String.fromEnvironment('EVENT_NAME');
  const qr = String.fromEnvironment('BIB_QR');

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

  testWidgets('a runner\'s pickup QR, the record, « Remis », then the same QR flagged', (t) async {
    app.main();
    await settle(t, 5);
    while (find.text('Suivant').evaluate().isNotEmpty) {
      await tapText(t, 'Suivant');
    }
    if (find.text('Commencez').evaluate().isNotEmpty) await tapText(t, 'Commencez');

    if (find.text('Connexion').evaluate().isNotEmpty) {
      await t.enterText(find.byType(TextField).at(0), email);
      await t.enterText(find.byType(TextField).at(1), password);
      await tapText(t, 'Connexion');
      await settle(t, 5);
    }
    await tapText(t, eventName);
    await settle(t, 3);
    await tapText(t, 'Guichet');
    await settle(t, 2);
    await shot('1-guichet');
    expect(find.text('Retrait des dossards'), findsOneWidget);

    // The terminal's trigger reads the runner's pickup QR
    HardwareScanner.instance.debugEmit(qr);
    await settle(t, 6);
    await shot('2-fiche');
    expect(find.text('À remettre'), findsOneWidget);
    await tapText(t, 'Remis');
    await settle(t, 3);
    await shot('3-remis');
    expect(find.text('Dossard remis'), findsOneWidget);

    await t.pageBack();
    await settle(t, 3);
    HardwareScanner.instance.debugEmit(qr);
    await settle(t, 6);
    await shot('4-deja-retire');
    expect(find.textContaining('Dossard déjà retiré le'), findsOneWidget);
  });
}
