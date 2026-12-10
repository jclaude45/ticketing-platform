// Rotating QR of an « app only » event on a simulator against a local backend. Needs the
// development helper on localhost:8765, the account 081 000 0002 holding a bought ticket of
// an event set « app only », and a controller of that event (CONTROLLER_EMAIL / _PASSWORD).
// The fixed QR must be turned away at the door, the code shown by the app let through.
import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:intl/date_symbol_data_local.dart';
import 'package:qr_flutter/qr_flutter.dart';
import 'package:zaya_app/app.dart';

final _helper = Dio(BaseOptions(baseUrl: 'http://localhost:8765'));
final _api = Dio(BaseOptions(baseUrl: 'http://localhost:3001/api/v1', headers: {'X-Platform': 'mobile'}, validateStatus: (_) => true));
const _event = String.fromEnvironment('APP_ONLY_EVENT');

Future<void> shot(WidgetTester t, String name, [int ms = 1500]) async {
  await settle(t, ms);
  await _helper.get('/shot', queryParameters: {'name': name});
}

Future<void> settle(WidgetTester t, [int ms = 1500]) async {
  for (var i = 0; i < ms ~/ 100; i++) {
    await t.pump(const Duration(milliseconds: 100));
  }
}

Future<void> tapText(WidgetTester t, String text, [int ms = 1500]) async {
  final f = find.text(text);
  await t.ensureVisible(f.first);
  await t.pump();
  await t.tap(f.first);
  await settle(t, ms);
}

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('the QR turns every 30 seconds and only the live one enters', (t) async {
    await initializeDateFormatting('fr');
    await const FlutterSecureStorage().deleteAll();
    await t.pumpWidget(const ProviderScope(child: ZayaApp()));
    await settle(t, 3000);
    await tapText(t, 'Explorer sans compte', 2500);
    await tapText(t, 'Billets');
    await t.tap(find.text('Se connecter').last);
    await settle(t, 2000);
    await t.enterText(find.byType(TextField), '81 000 0002');
    await tapText(t, 'Recevoir mon code SMS', 2500);
    await t.enterText(find.byType(TextField), (await _helper.get<String>('/code')).data!);
    await settle(t, 4000);

    await tapText(t, 'Kinshasa Live Festival', 2000);
    await t.drag(find.byType(ListView).first, const Offset(0, -350));
    await shot(t, '01_qr_direct');
    String shown() => (t.widget<QrImageView>(find.byType(QrImageView)).key! as ValueKey<String>).value.substring(3);
    final first = shown();
    final live = jsonDecode(first) as Map<String, dynamic>;
    expect(live['r'], matches(RegExp(r'^[A-Z2-7]{8}$')));

    // At the door
    final login = await _api.post('/auth/controller-login', data: {
      'email': const String.fromEnvironment('CONTROLLER_EMAIL'),
      'password': const String.fromEnvironment('CONTROLLER_PASSWORD'),
    });
    final token = (login.data['data'] ?? login.data)['accessToken'] as String;
    Future<Map> scan(String qr) async {
      final r = await _api.post('/validation/events/$_event/scan',
          data: {'qrContent': qr}, options: Options(headers: {'Authorization': 'Bearer $token'}));
      return (r.data['data'] ?? r.data) as Map;
    }

    final fixed = await scan(jsonEncode(Map.of(live)..remove('r')));
    expect(fixed['result'], 'INVALID');
    expect(fixed['message'], contains('app ZAYA'));
    final copy = await scan(jsonEncode(Map.of(live)..['r'] = 'AAAAAAAA'));
    expect(copy['result'], 'INVALID');
    final entered = await scan(shown());
    expect(entered['result'], 'VALID');

    // Half a minute later: another code on the screen
    await shot(t, '02_qr_30s_plus_tard', 31000);
    expect(shown(), isNot(first));
  });
}
