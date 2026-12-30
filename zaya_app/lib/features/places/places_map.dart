import 'dart:async';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:google_maps_flutter/google_maps_flutter.dart';

import '../../core/theme.dart';
import 'places_data.dart';
import 'places_screen.dart';

/// The map of the places (LIE-02), on Google Maps. Kept in this one widget so that the map can
/// be changed without touching the rest. Single places are pins in their category's colour;
/// zoomed out, nearby places are grouped in a circle with their number (a tap zooms in).
/// A tap on a pin shows the place below the map; a tap on that card opens its page.
class PlacesMap extends StatefulWidget {
  final double latitude;
  final double longitude;
  final String? category;

  /// The phone's position is known (the blue dot is shown)
  final bool showMyLocation;

  const PlacesMap({
    super.key,
    required this.latitude,
    required this.longitude,
    this.category,
    this.showMyLocation = false,
  });

  @override
  State<PlacesMap> createState() => _PlacesMapState();
}

class _PlacesMapState extends State<PlacesMap> {
  GoogleMapController? _map;
  Set<Marker> _markers = {};
  PlaceCard? _selected;
  double _zoom = 15;
  Timer? _debounce;
  int _request = 0;
  final Map<int, BitmapDescriptor> _clusterIcons = {};

  @override
  void didUpdateWidget(PlacesMap old) {
    super.didUpdateWidget(old);
    if (old.category != widget.category) {
      _selected = null;
      _load();
    }
    if (old.latitude != widget.latitude || old.longitude != widget.longitude) {
      _map?.animateCamera(CameraUpdate.newLatLng(LatLng(widget.latitude, widget.longitude)));
    }
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _map?.dispose();
    super.dispose();
  }

  /// Hue of a category's pin, close to its colours on the cards
  static double _hue(String category) => switch (category) {
    'bar' => 30,
    'lounge' => 270,
    'restaurant' => 0,
    'cafe' => 25,
    'hotel' => 220,
    'hall' => 330,
    'worship' => 175,
    'sport' => 130,
    'culture' => 45,
    'outdoor' => 90,
    _ => 30,
  };

  /// An orange circle with the number of places it groups
  Future<BitmapDescriptor> _clusterIcon(int count) async {
    final key = count > 99 ? 100 : count;
    final cached = _clusterIcons[key];
    if (cached != null) return cached;
    final ratio = ui.PlatformDispatcher.instance.views.first.devicePixelRatio;
    final size = (count > 99 ? 56.0 : count > 9 ? 48.0 : 42.0) * ratio;
    final recorder = ui.PictureRecorder();
    final canvas = Canvas(recorder);
    final center = Offset(size / 2, size / 2);
    canvas.drawCircle(center, size / 2, Paint()..color = Colors.white);
    canvas.drawCircle(center, size / 2 - 3 * ratio, Paint()..color = ZColors.orange);
    final text = TextPainter(
      text: TextSpan(
        text: count > 99 ? '99+' : '$count',
        style: TextStyle(color: ZColors.onOrange, fontSize: 15 * ratio, fontWeight: FontWeight.w700),
      ),
      textDirection: TextDirection.ltr,
    )..layout();
    text.paint(canvas, center - Offset(text.width / 2, text.height / 2));
    final image = await recorder.endRecording().toImage(size.ceil(), size.ceil());
    final bytes = await image.toByteData(format: ui.ImageByteFormat.png);
    final icon = BitmapDescriptor.bytes(bytes!.buffer.asUint8List(), imagePixelRatio: ratio);
    _clusterIcons[key] = icon;
    return icon;
  }

  Future<void> _load() async {
    final map = _map;
    if (map == null) return;
    final request = ++_request;
    try {
      final bounds = await map.getVisibleRegion();
      final r = await fetchMap(
        south: bounds.southwest.latitude,
        west: bounds.southwest.longitude,
        north: bounds.northeast.latitude,
        east: bounds.northeast.longitude,
        zoom: _zoom,
        category: widget.category,
      );
      if (!mounted || request != _request) return;
      final markers = <Marker>{
        for (final p in r.places)
          Marker(
            markerId: MarkerId(p.id),
            position: LatLng(p.latitude, p.longitude),
            icon: BitmapDescriptor.defaultMarkerWithHue(_hue(p.category)),
            consumeTapEvents: true,
            onTap: () => setState(() => _selected = p),
          ),
      };
      for (final (i, c) in r.clusters.indexed) {
        markers.add(Marker(
          markerId: MarkerId('cluster-$i-${c.latitude}-${c.longitude}'),
          position: LatLng(c.latitude, c.longitude),
          icon: await _clusterIcon(c.count),
          anchor: const Offset(0.5, 0.5),
          consumeTapEvents: true,
          onTap: () => _map?.animateCamera(CameraUpdate.newLatLngZoom(LatLng(c.latitude, c.longitude), _zoom + 2)),
        ));
      }
      if (mounted && request == _request) setState(() => _markers = markers);
    } catch (_) {
      // Offline or the server busy: the pins already shown stay
    }
  }

  @override
  Widget build(BuildContext context) {
    return Stack(
      children: [
        GoogleMap(
          initialCameraPosition: CameraPosition(target: LatLng(widget.latitude, widget.longitude), zoom: _zoom),
          markers: _markers,
          myLocationEnabled: widget.showMyLocation,
          myLocationButtonEnabled: widget.showMyLocation,
          mapToolbarEnabled: false,
          zoomControlsEnabled: false,
          // The pins and the cards come from ZAYA; Google's own shops would only confuse
          style: _hidePoi,
          onMapCreated: (c) {
            _map = c;
            _load();
          },
          onCameraMove: (p) => _zoom = p.zoom,
          onCameraIdle: () {
            _debounce?.cancel();
            _debounce = Timer(const Duration(milliseconds: 250), _load);
          },
          onTap: (_) => setState(() => _selected = null),
        ),
        if (_selected != null)
          Positioned(
            left: 16,
            right: 16,
            bottom: 16,
            child: PlaceRow(place: _selected!),
          ),
      ],
    );
  }
}

/// Google's points of interest hidden: only ZAYA's places are shown
const _hidePoi = '''
[
  {"featureType": "poi.business", "stylers": [{"visibility": "off"}]},
  {"featureType": "poi.attraction", "stylers": [{"visibility": "off"}]}
]
''';
