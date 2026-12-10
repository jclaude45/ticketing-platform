// Walk through a race registration on a simulator against a local backend, taking screenshots.
// Needs the development helper on localhost:8765 (SMS code and screenshots) and a local
// database with the race example (prisma/seed-race-demo.ts). Only the free race is
// registered: the local backend may hold real FlexPay credentials. Run with
// --dart-define=API_URL=http://localhost:3001/api/v1 --dart-define=RACE_EVENT=<event id>.
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:intl/date_symbol_data_local.dart';
import 'package:zaya_app/app.dart';
import 'package:zaya_app/features/discover/event_screen.dart';

final _helper = Dio(BaseOptions(baseUrl: 'http://localhost:8765'));
const _event = String.fromEnvironment('RACE_EVENT');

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

Future<void> type(WidgetTester t, String label, String value) async {
  final f = find.byKey(ValueKey('runner-$label'));
  await t.ensureVisible(f);
  await t.enterText(f, value);
  await t.pump();
}

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('race page, registration to the free race, bib in the wallet', (t) async {
    await initializeDateFormatting('fr');
    await const FlutterSecureStorage().deleteAll();
    await t.pumpWidget(const ProviderScope(child: ZayaApp()));
    await settle(t, 3000);
    await tapText(t, 'Explorer sans compte', 2500);

    final nav = t.state<NavigatorState>(find.byType(Navigator).first);
    nav.push(MaterialPageRoute(builder: (_) => const EventScreen(eventId: _event)));
    await shot(t, '01_course', 3000);
    await t.drag(find.byType(ListView).first, const Offset(0, -700));
    await shot(t, '02_epreuves');

    // Not signed in: the number and the code first
    await tapText(t, 'S’inscrire', 2000);
    await t.enterText(find.byType(TextField), '81 000 0002');
    await tapText(t, 'Recevoir mon code SMS', 2500);
    final code = (await _helper.get<String>('/code')).data!;
    await t.enterText(find.byType(TextField), code);
    await settle(t, 3000);
    if (find.text('Comment tu t’appelles ?').evaluate().isNotEmpty) {
      await t.enterText(find.byType(TextFormField).first, 'Grâce');
      await tapText(t, 'Continuer', 3000);
    }
    await shot(t, '03_inscription', 2500);

    // A missing field is said before anything is sent
    await tapText(t, 'Valider l’inscription');
    await shot(t, '04_champs_manquants');

    await tapText(t, '5 km populaire');
    await type(t, 'Prénom', 'Grâce');
    // Another runner each run: the same runner twice on a race is refused
    const names = ['Kabeya', 'Lukusa', 'Ilunga', 'Tshala', 'Mwamba', 'Kalala', 'Ngalula', 'Mukendi'];
    await type(t, 'Nom', names[DateTime.now().minute % names.length]);
    // Birth date typed in the picker
    await tapFinder(t, find.text('Choisir').first);
    await tapFinder(t, find.byIcon(Icons.edit_outlined), 800);
    await t.enterText(find.byType(TextField).last, '14/03/1995');
    await tapText(t, 'OK');
    await tapText(t, 'Femme', 500);
    await type(t, 'E-mail', 'grace.mbuyi.zaya.test@gmail.com');
    await type(t, 'Contact d’urgence', 'Paul Mbuyi');
    await type(t, 'Son téléphone', '0820000003');
    // T-shirt size
    await tapFinder(t, find.text('Choisir').first, 800);
    await tapText(t, 'M', 800);
    await shot(t, '05_formulaire');
    await tapText(t, 'J’accepte le règlement de la course', 500);
    await tapText(t, 'Recevoir aussi le dossard sur WhatsApp', 500);
    await tapText(t, 'Lire le règlement');
    await shot(t, '06_reglement');
    nav.pop();
    await settle(t);
    await shot(t, '07_formulaire_bas');

    await tapText(t, 'Valider l’inscription', 4000);
    await shot(t, '08_inscrit', 2000);
    expect(find.text('Tu es inscrit !'), findsOneWidget);

    await tapText(t, 'Voir mon dossard', 3000);
    await shot(t, '09_billets', 2000);
    await tapText(t, 'Voir mon dossard', 2000);
    await shot(t, '10_dossard');
    await t.drag(find.byType(ListView).first, const Offset(0, -700));
    await shot(t, '11_dossard_bas');
  });
}
