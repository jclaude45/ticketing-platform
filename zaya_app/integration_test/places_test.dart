// Walk through the places of the city (lot N1) on a simulator against a local backend started
// with PLACES_ENABLED=true and places imported, taking screenshots. Needs the development
// helper on localhost:8765 (simctl screenshots); the position
// is given by the test (Gombe). Run with
// --dart-define=API_URL=http://localhost:3001/api/v1.
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:intl/date_symbol_data_local.dart';
import 'package:zaya_app/app.dart';
import 'package:zaya_app/features/places/places_data.dart';
import 'package:zaya_app/features/places/places_screen.dart';
import 'package:zaya_app/features/places/sources_screen.dart';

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

Future<void> tapFinder(WidgetTester t, Finder f, [int ms = 1500]) async {
  await t.ensureVisible(f.first);
  await t.pump();
  await t.tap(f.first);
  await settle(t, ms);
}

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('places around me, a place\'s page, search with a typo, sources', (t) async {
    await initializeDateFormatting('fr');
    await const FlutterSecureStorage().deleteAll();
    // The phone's position is set here (Gombe): iOS forgets the permission at each install
    await t.pumpWidget(ProviderScope(
      overrides: [positionProvider.overrideWith((ref) async => (lat: -4.3050, lon: 15.3050))],
      child: const ZayaApp(),
    ));
    await settle(t, 3000);
    await tapFinder(t, find.text('Explorer sans compte'), 2500);

    // « Recherche »: the entry to the places, then a typo still finds Chez Ntemba
    await tapFinder(t, find.text('Recherche'), 2500);
    await shot(t, '01_recherche');
    await t.enterText(find.byType(TextField).first, 'ntemva');
    await shot(t, '02_recherche_faute', 3500);
    expect(find.textContaining('Ntemba'), findsWidgets);

    final nav = t.state<NavigatorState>(find.byType(Navigator).first);
    // The « Lieux » tab opens on the map; « Liste » shows the square cards
    await tapFinder(t, find.text('Lieux').last, 6000);
    await shot(t, '03a_carte', 2000);
    // Without a Google Maps key in the build, the tab shows the list directly
    if (find.text('Liste').evaluate().isNotEmpty) await tapFinder(t, find.text('Liste'), 4000);
    await settle(t, 3000);
    await shot(t, '03_lieux', 1500);
    expect(find.byType(PlaceTile), findsWidgets);

    await tapFinder(t, find.text('Lounge et boîte de nuit'), 3000);
    await shot(t, '04_lieux_lounges');

    await tapFinder(t, find.byType(PlaceTile), 3000);
    await shot(t, '05_fiche');
    await tapFinder(t, find.byType(BackButton).last, 2000);
    // Back to the top of the list, where the filters are
    await t.drag(find.byType(CustomScrollView).last, const Offset(0, 3000));
    await settle(t);
    await tapFinder(t, find.text('À moins de 500 m'), 3000);
    await shot(t, '06_lieux_500m');

    nav.push(MaterialPageRoute(builder: (_) => const SourcesScreen()));
    await shot(t, '07_sources');
  });
}
