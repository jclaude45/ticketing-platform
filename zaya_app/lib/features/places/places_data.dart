import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:geolocator/geolocator.dart';

import '../../core/api/api_client.dart';
import '../../core/api/api_exception.dart';
import '../discover/events_data.dart';

/// A place of the city in a list or on the map (GET /places, /places/search)
class PlaceCard {
  final String id;
  final String name;
  final String category;
  final String categoryLabel;
  final String? commune;
  final double latitude;
  final double longitude;
  final bool partner;

  /// ZAYA's own photo of the place, if the team or the manager sent one
  final String? photoUrl;

  /// Metres from the point the list starts from; null when unknown
  final int? distance;

  const PlaceCard({
    required this.id,
    required this.name,
    required this.category,
    required this.categoryLabel,
    this.commune,
    required this.latitude,
    required this.longitude,
    this.partner = false,
    this.photoUrl,
    this.distance,
  });

  factory PlaceCard.fromJson(Map<String, dynamic> j) => PlaceCard(
    id: j['id'] as String,
    name: j['name'] as String? ?? '',
    category: j['category'] as String? ?? '',
    categoryLabel: j['categoryLabel'] as String? ?? '',
    commune: j['commune'] as String?,
    latitude: (j['latitude'] as num).toDouble(),
    longitude: (j['longitude'] as num).toDouble(),
    partner: j['partner'] == true,
    photoUrl: j['photoUrl'] as String?,
    distance: (j['distance'] as num?)?.toInt(),
  );
}

/// An event of the place's page (its upcoming events)
class PlaceEvent {
  final String id;
  final String name;
  final DateTime start;
  final String? bannerUrl;
  const PlaceEvent({required this.id, required this.name, required this.start, this.bannerUrl});

  factory PlaceEvent.fromJson(Map<String, dynamic> j) => PlaceEvent(
    id: j['id'] as String,
    name: j['name'] as String? ?? '',
    start: DateTime.parse(j['startDate'] as String),
    bannerUrl: j['bannerUrl'] as String?,
  );
}

/// Where a data set comes from, with the attribution its licence asks for (LIE-10)
class DataSource {
  final String key;
  final String label;
  final String license;
  final String attribution;
  final String url;
  const DataSource({required this.key, required this.label, required this.license, required this.attribution, required this.url});

  factory DataSource.fromJson(Map<String, dynamic> j) => DataSource(
    key: j['key'] as String? ?? '',
    label: j['label'] as String? ?? '',
    license: j['license'] as String? ?? '',
    attribution: j['attribution'] as String? ?? '',
    url: j['url'] as String? ?? '',
  );
}

/// A place's page: stored data only (GET /places/:id)
class PlaceDetail extends PlaceCard {
  final String? address;
  final String? phone;
  final String? website;
  final Map<String, String> socials;
  final List<PlaceEvent> events;
  final List<DataSource> sources;

  const PlaceDetail({
    required super.id,
    required super.name,
    required super.category,
    required super.categoryLabel,
    super.commune,
    required super.latitude,
    required super.longitude,
    super.partner,
    super.photoUrl,
    super.distance,
    this.address,
    this.phone,
    this.website,
    this.socials = const {},
    this.events = const [],
    this.sources = const [],
  });

  factory PlaceDetail.fromJson(Map<String, dynamic> j) {
    final c = PlaceCard.fromJson(j);
    return PlaceDetail(
      id: c.id,
      name: c.name,
      category: c.category,
      categoryLabel: c.categoryLabel,
      commune: c.commune,
      latitude: c.latitude,
      longitude: c.longitude,
      partner: c.partner,
      photoUrl: c.photoUrl,
      distance: c.distance,
      address: j['address'] as String?,
      phone: j['phone'] as String?,
      website: j['website'] as String?,
      socials: ((j['socials'] as Map?) ?? const {}).map((k, v) => MapEntry('$k', '$v')),
      events: ((j['events'] as List?) ?? const []).map((e) => PlaceEvent.fromJson(e as Map<String, dynamic>)).toList(),
      sources: ((j['sources'] as List?) ?? const []).map((e) => DataSource.fromJson(e as Map<String, dynamic>)).toList(),
    );
  }
}

/// Filters, communes and sources (GET /places/meta). Null when the places are not open yet
/// (PLACES_ENABLED off on the server): the app then shows nothing of them.
class PlacesMeta {
  final List<(String, String)> categories;
  final List<int> distances;
  final List<(String, double, double)> communes;
  final List<DataSource> sources;
  const PlacesMeta({required this.categories, required this.distances, required this.communes, required this.sources});
}

final placesMetaProvider = FutureProvider<PlacesMeta?>((ref) async {
  try {
    final j = await ApiClient.instance.get('/places/meta') as Map<String, dynamic>;
    return PlacesMeta(
      categories: ((j['categories'] as List?) ?? const [])
          .map((c) => ((c as Map)['key'] as String, c['label'] as String))
          .toList(),
      distances: ((j['distances'] as List?) ?? const []).map((d) => (d as num).toInt()).toList(),
      communes: ((j['communes'] as List?) ?? const [])
          .map((c) => ((c as Map)['name'] as String, (c['latitude'] as num).toDouble(), (c['longitude'] as num).toDouble()))
          .toList(),
      sources: ((j['sources'] as List?) ?? const []).map((e) => DataSource.fromJson(e as Map<String, dynamic>)).toList(),
    );
  } catch (e) {
    // 404: not open yet. Another failure (offline) is an error: the screens hide the places
    // and ask again on the next refresh
    if (ApiException.from(e).statusCode == 404) return null;
    rethrow;
  }
});

/// The phone's position, if the person allows it; null otherwise (the list then starts from
/// the chosen commune's centre, LIE-01). Asked once, when the « Lieux » list opens.
final positionProvider = FutureProvider.autoDispose<({double lat, double lon})?>((ref) async {
  try {
    if (!await Geolocator.isLocationServiceEnabled()) return null;
    var p = await Geolocator.checkPermission();
    if (p == LocationPermission.denied) p = await Geolocator.requestPermission();
    if (p == LocationPermission.denied || p == LocationPermission.deniedForever) return null;
    final last = await Geolocator.getLastKnownPosition();
    final pos = last ?? await Geolocator.getCurrentPosition(
      locationSettings: const LocationSettings(accuracy: LocationAccuracy.medium, timeLimit: Duration(seconds: 10)),
    );
    return (lat: pos.latitude, lon: pos.longitude);
  } catch (_) {
    return null;
  }
});

/// What the « Lieux » list asks for
class PlacesQuery {
  final double? lat;
  final double? lon;
  final String? commune;
  final String? category;
  final int radius;

  const PlacesQuery({this.lat, this.lon, this.commune, this.category, this.radius = 3000});

  @override
  bool operator ==(Object other) =>
      other is PlacesQuery &&
      other.lat == lat &&
      other.lon == lon &&
      other.commune == commune &&
      other.category == category &&
      other.radius == radius;

  @override
  int get hashCode => Object.hash(lat, lon, commune, category, radius);
}

/// A page of the list: the places and where the next page starts
class PlacesPage {
  final List<PlaceCard> places;
  final String? nextCursor;
  const PlacesPage(this.places, this.nextCursor);
}

Future<PlacesPage> fetchPlaces(PlacesQuery q, {String? cursor}) async {
  final body = await ApiClient.instance.get('/places', query: {
    if (q.lat != null) 'lat': q.lat,
    if (q.lon != null) 'lon': q.lon,
    if (q.lat == null && q.commune != null) 'commune': q.commune,
    if (q.category != null) 'category': q.category,
    'radius': q.radius,
    'limit': 30,
    'cursor': ?cursor,
  }) as Map<String, dynamic>;
  return PlacesPage(
    ((body['data'] as List?) ?? const []).map((e) => PlaceCard.fromJson(e as Map<String, dynamic>)).toList(),
    body['nextCursor'] as String?,
  );
}

final placeProvider = FutureProvider.autoDispose.family<PlaceDetail, String>(
  (ref, id) async => PlaceDetail.fromJson(await ApiClient.instance.get('/places/$id') as Map<String, dynamic>),
);

/// Places and events by name, tolerant of typos and accents (LIE-04)
final placeSearchProvider = FutureProvider.autoDispose.family<({List<PlaceCard> places, List<PublicEvent> events}), String>((ref, q) async {
  final j = await ApiClient.instance.get('/places/search', query: {'q': q}) as Map<String, dynamic>;
  return (
    places: ((j['places'] as List?) ?? const []).map((e) => PlaceCard.fromJson(e as Map<String, dynamic>)).toList(),
    events: ((j['events'] as List?) ?? const []).map((e) => PublicEvent.fromJson(e as Map<String, dynamic>)).toList(),
  );
});

/// « 350 m », « 1,2 km »
String distanceText(int meters) =>
    meters < 1000 ? '$meters m' : '${(meters / 1000).toStringAsFixed(1).replaceAll('.', ',')} km';

/// A group of nearby places on the zoomed-out map
class PlaceCluster {
  final double latitude;
  final double longitude;
  final int count;
  const PlaceCluster(this.latitude, this.longitude, this.count);
}

/// The visible places of a map area: single places, and groups when zoomed out (LIE-02)
Future<({List<PlaceCard> places, List<PlaceCluster> clusters})> fetchMap({
  required double south,
  required double west,
  required double north,
  required double east,
  required double zoom,
  String? category,
}) async {
  final j = await ApiClient.instance.get('/places/map', query: {
    'south': south,
    'west': west,
    'north': north,
    'east': east,
    'zoom': zoom.round(),
    'category': ?category,
  }) as Map<String, dynamic>;
  return (
    places: ((j['places'] as List?) ?? const []).map((e) => PlaceCard.fromJson(e as Map<String, dynamic>)).toList(),
    clusters: ((j['clusters'] as List?) ?? const [])
        .map((c) => PlaceCluster((c['latitude'] as num).toDouble(), (c['longitude'] as num).toDouble(), (c['count'] as num).toInt()))
        .toList(),
  );
}

/// A Google Maps key is built into the app (asked to the native side: Info.plist on iOS, the
/// manifest on Android). Without one the map would crash or stay grey: « Lieux » shows the list.
final mapAvailableProvider = FutureProvider<bool>((ref) async {
  try {
    return await const MethodChannel('zaya/maps').invokeMethod<bool>('hasKey') ?? false;
  } catch (_) {
    return false;
  }
});
