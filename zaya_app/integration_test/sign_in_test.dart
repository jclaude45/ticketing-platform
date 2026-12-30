// Sign-in with a number that already has an account, on a simulator against a local backend
// (SMS off: the code is read from its log by the development helper on localhost:8765, which
// also takes the screenshots). Run with --dart-define=API_URL=http://localhost:3001/api/v1.
import 'dart:math';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:intl/date_symbol_data_local.dart';
import 'package:zaya_app/app.dart';

final _helper = Dio(BaseOptions(baseUrl: 'http://localhost:8765'));

Future<void> settle(WidgetTester t, [int ms = 1500]) async {
  for (var i = 0; i < ms ~/ 100; i++) {
    await t.pump(const Duration(milliseconds: 100));
  }
}

Future<void> shot(WidgetTester t, String name, [int ms = 1500]) async {
  await settle(t, ms);
  await _helper.get('/shot', queryParameters: {'name': name});
}

Future<void> tapText(WidgetTester t, String text, [int ms = 1500]) async {
  final f = find.text(text);
  await t.ensureVisible(f.first);
  await t.pump();
  await t.tap(f.first);
  await settle(t, ms);
}

/// Profil › Se connecter › number › code
Future<void> signIn(WidgetTester t, String phone) async {
  await tapText(t, 'Profil', 2000);
  await tapText(t, 'Se connecter', 2000);
  await t.enterText(find.byType(TextField).first, phone);
  await tapText(t, 'Recevoir mon code SMS', 3000);
  final code = (await _helper.get<String>('/code')).data!;
  await t.enterText(find.byType(TextField).first, code);
  await settle(t, 3500);
}

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('a known number signs in without the name step, and is told so', (t) async {
    await initializeDateFormatting('fr');
    final phone = '81 ${100 + Random().nextInt(899)} ${1000 + Random().nextInt(8999)}';

    // First time: a new account asks for the name
    await const FlutterSecureStorage().deleteAll();
    await t.pumpWidget(const ProviderScope(child: ZayaApp()));
    await settle(t, 3000);
    await tapText(t, 'Explorer sans compte', 2500);
    await signIn(t, phone);
    await shot(t, 's1_nouveau_compte');
    expect(find.text('Comment tu t’appelles ?'), findsOneWidget);
    await t.enterText(find.byType(TextFormField).first, 'Grâce');
    await tapText(t, 'Continuer', 3000);

    // Another phone (the storage emptied): the same number signs in at once and is told.
    // The server sends a new code to a number after a minute only
    await settle(t, 62000);
    await const FlutterSecureStorage().deleteAll();
    await t.pumpWidget(const SizedBox());
    await t.pumpWidget(const ProviderScope(child: ZayaApp()));
    await settle(t, 3000);
    await tapText(t, 'Explorer sans compte', 2500);
    await signIn(t, phone);
    await shot(t, 's2_compte_existant');
    expect(find.text('Content de te revoir, Grâce !'), findsOneWidget);
    expect(find.textContaining('déconnecté'), findsOneWidget);
    await tapText(t, 'OK', 2500);
    expect(find.text('Comment tu t’appelles ?'), findsNothing);
    await shot(t, 's3_connecte');
  });
}
