// Ticket transfer on a simulator against a local backend, taking screenshots. Needs the
// development helper on localhost:8765 and, for the account 081 000 0002, a bought ticket
// (source ONLINE) to an event of the local database still to come.
// Run with --dart-define=API_URL=http://localhost:3001/api/v1.
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:intl/date_symbol_data_local.dart';
import 'package:zaya_app/app.dart';

final _helper = Dio(BaseOptions(baseUrl: 'http://localhost:8765'));

Future<void> shot(WidgetTester t, String name, [int ms = 1500]) async {
  await settle(t, ms);
  await _helper.get('/shot', queryParameters: {'name': name});
}

Future<void> settle(WidgetTester t, [int ms = 1500]) async {
  for (var i = 0; i < ms ~/ 100; i++) {
    await t.pump(const Duration(milliseconds: 100));
  }
}

Future<void> tapFinder(WidgetTester t, Finder f, [int ms = 1500]) async {
  await t.ensureVisible(f.first);
  await t.pump();
  await t.tap(f.first);
  await settle(t, ms);
}

Future<void> tapText(WidgetTester t, String text, [int ms = 1500]) => tapFinder(t, find.text(text), ms);

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('a bought ticket is given to another number', (t) async {
    await initializeDateFormatting('fr');
    await const FlutterSecureStorage().deleteAll();
    await t.pumpWidget(const ProviderScope(child: ZayaApp()));
    await settle(t, 3000);
    await tapText(t, 'Explorer sans compte', 2500);
    await tapText(t, 'Billets', 1500);
    await tapFinder(t, find.text('Se connecter').last, 2000);
    await t.enterText(find.byType(TextField), '81 000 0002');
    await tapText(t, 'Recevoir mon code SMS', 2500);
    final code = (await _helper.get<String>('/code')).data!;
    await t.enterText(find.byType(TextField), code);
    await settle(t, 4000);
    await shot(t, '01_billets');

    await tapText(t, 'Kinshasa Live Festival', 2000);
    await t.drag(find.byType(ListView).first, const Offset(0, -500));
    await shot(t, '02_billet');
    await tapText(t, 'Transférer ce billet');
    await shot(t, '03_transfert');

    // Nothing typed: said at once
    await tapFinder(t, find.text('Transférer').last);
    await shot(t, '04_transfert_vide');

    await t.enterText(find.byType(TextField).first, 'Paul Kabeya');
    await t.enterText(find.byType(TextField).last, '82 000 0010');
    await tapFinder(t, find.text('Transférer').last);
    await shot(t, '05_confirmation');
    await tapFinder(t, find.text('Transférer').last, 2000);
    expect(find.text('Billet transféré à Paul Kabeya'), findsOneWidget);
    await shot(t, '06_transfere', 300);
    await shot(t, '07_billets_apres', 4000);
    expect(find.text('Kinshasa Live Festival'), findsNothing);
  });
}
