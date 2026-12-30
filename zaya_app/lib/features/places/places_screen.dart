import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/i18n.dart';
import '../../core/theme.dart';
import '../../core/widgets.dart';
import 'place_screen.dart';
import 'places_map.dart';
import 'places_data.dart';

/// Icon of each ZAYA category
IconData placeIcon(String category) => switch (category) {
  'bar' => Icons.local_bar_rounded,
  'lounge' => Icons.nightlife_rounded,
  'restaurant' => Icons.restaurant_rounded,
  'cafe' => Icons.local_cafe_rounded,
  'hotel' => Icons.hotel_rounded,
  'hall' => Icons.celebration_rounded,
  'worship' => Icons.church_rounded,
  'sport' => Icons.stadium_rounded,
  'culture' => Icons.museum_rounded,
  'outdoor' => Icons.park_rounded,
  _ => Icons.place_rounded,
};

/// Two warm colours per category: the picture of a place that has no photo yet
(Color, Color) placeColors(String category) => switch (category) {
  'bar' => (const Color(0xFFFF8700), const Color(0xFFB45309)),
  'lounge' => (const Color(0xFF7C3AED), const Color(0xFF2A1458)),
  'restaurant' => (const Color(0xFFE0362C), const Color(0xFF8A1C14)),
  'cafe' => (const Color(0xFFB7794A), const Color(0xFF5C3A1E)),
  'hotel' => (const Color(0xFF2563EB), const Color(0xFF172554)),
  'hall' => (const Color(0xFFDB2777), const Color(0xFF6B0F3A)),
  'worship' => (const Color(0xFF0F766E), const Color(0xFF083B37)),
  'sport' => (const Color(0xFF16A34A), const Color(0xFF0B4A22)),
  'culture' => (const Color(0xFFCA8A04), const Color(0xFF5A3D02)),
  'outdoor' => (const Color(0xFF65A30D), const Color(0xFF2D4A06)),
  _ => (ZColors.orange, const Color(0xFF7A3E00)),
};

/// The square picture of a place: its photo, else its category's colours and icon
class PlaceVisual extends StatelessWidget {
  final PlaceCard place;
  final BorderRadius radius;
  final double iconSize;
  const PlaceVisual({super.key, required this.place, this.radius = const BorderRadius.all(Radius.circular(12)), this.iconSize = 44});

  @override
  Widget build(BuildContext context) {
    if (place.photoUrl != null && place.photoUrl!.isNotEmpty) {
      return EventPoster(url: place.photoUrl, radius: radius);
    }
    final (a, b) = placeColors(place.category);
    return ClipRRect(
      borderRadius: radius,
      child: Container(
        decoration: BoxDecoration(
          gradient: LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [a, b]),
        ),
        child: Stack(
          children: [
            Positioned(
              right: -iconSize * 0.35,
              bottom: -iconSize * 0.35,
              child: Icon(placeIcon(place.category), size: iconSize * 2.4, color: Colors.white.withValues(alpha: 0.13)),
            ),
            Center(child: Icon(placeIcon(place.category), size: iconSize, color: Colors.white)),
          ],
        ),
      ),
    );
  }
}

/// A place in a grid, square like the events: picture, name, category, distance
class PlaceTile extends StatelessWidget {
  final PlaceCard place;
  const PlaceTile({super.key, required this.place});

  @override
  Widget build(BuildContext context) {
    final s = S.of(context);
    final p = place;
    return ZCard(
      padding: const EdgeInsets.all(8),
      onTap: () => openPlace(context, p),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Stack(
            children: [
              AspectRatio(aspectRatio: 1, child: PlaceVisual(place: p)),
              if (p.distance != null)
                Positioned(
                  left: 6,
                  top: 6,
                  child: ZPill(distanceText(p.distance!), color: ZColors.card, textColor: ZColors.ink),
                ),
              if (p.partner)
                Positioned(
                  right: 6,
                  top: 6,
                  child: ZPill(s.partnerBadge, color: ZColors.orange, textColor: ZColors.onOrange),
                ),
            ],
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(4, 10, 4, 0),
            child: Text(p.name, maxLines: 2, overflow: TextOverflow.ellipsis, style: zText(ZSize.body, weight: ZWeight.bold, height: 1.25)),
          ),
          const Spacer(),
          Padding(
            padding: const EdgeInsets.fromLTRB(4, 0, 4, 4),
            child: Text(
              [p.categoryLabel, ?p.commune].join(' · '),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: zText(ZSize.small, color: ZColors.muted),
            ),
          ),
        ],
      ),
    );
  }
}

/// Two columns of square place cards, as the events of the home screen
Widget placesGrid(List<PlaceCard> places) => SliverPadding(
  padding: const EdgeInsets.symmetric(horizontal: 24),
  sliver: SliverGrid.builder(
    gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
      crossAxisCount: 2,
      mainAxisSpacing: 14,
      crossAxisSpacing: 14,
      childAspectRatio: 0.68,
    ),
    itemCount: places.length,
    itemBuilder: (_, i) => PlaceTile(place: places[i]),
  ),
);

void openPlace(BuildContext context, PlaceCard p) =>
    Navigator.of(context).push(MaterialPageRoute(builder: (_) => PlaceScreen(placeId: p.id, preview: p)));

/// « Lieux »: the places of the city around the buyer, on the map (LIE-02) or as a list nearest
/// first (LIE-01, LIE-03). Without the phone's position, around the centre of the chosen commune.
/// It is a tab of the home shell (`asTab`) or a page of its own.
class PlacesScreen extends ConsumerStatefulWidget {
  final bool asTab;
  const PlacesScreen({super.key, this.asTab = false});

  @override
  ConsumerState<PlacesScreen> createState() => _PlacesScreenState();
}

class _PlacesScreenState extends ConsumerState<PlacesScreen> {
  String? _category;
  int _radius = 3000;
  bool _showMap = true;
  String _commune = 'Gombe';
  bool _useCommune = false;

  final List<PlaceCard> _places = [];
  String? _next;
  bool _loading = false;
  Object? _error;
  PlacesQuery? _loaded;

  PlacesQuery _query(({double lat, double lon})? pos) {
    final here = pos != null && !_useCommune;
    return PlacesQuery(
      lat: here ? pos.lat : null,
      lon: here ? pos.lon : null,
      commune: here ? null : _commune,
      category: _category,
      radius: _radius,
    );
  }

  Future<void> _load(PlacesQuery q, {bool more = false}) async {
    if (_loading) return;
    setState(() {
      _loading = true;
      _error = null;
      if (!more) {
        _places.clear();
        _next = null;
      }
      _loaded = q;
    });
    try {
      final page = await fetchPlaces(q, cursor: more ? _next : null);
      if (!mounted || _loaded != q) return;
      setState(() {
        _places.addAll(page.places);
        _next = page.nextCursor;
      });
    } catch (e) {
      if (mounted) setState(() => _error = e);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _pickCommune(PlacesMeta meta, bool hasPosition) async {
    final s = S.of(context);
    final picked = await showModalBottomSheet<String>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) => SafeArea(
        child: ConstrainedBox(
          constraints: BoxConstraints(maxHeight: MediaQuery.of(ctx).size.height * 0.7),
          child: ListView(
            shrinkWrap: true,
            padding: const EdgeInsets.fromLTRB(24, 0, 24, 12),
            children: [
              Text(s.chooseCommune, style: zText(ZSize.h2, weight: ZWeight.bold)),
              const SizedBox(height: 8),
              if (hasPosition)
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  leading: const Icon(Icons.my_location_rounded, color: ZColors.orange),
                  title: Text(s.aroundMe, style: zText(ZSize.title, weight: ZWeight.medium)),
                  trailing: !_useCommune ? const Icon(Icons.check_rounded, color: ZColors.orange) : null,
                  onTap: () => Navigator.pop(ctx, ''),
                ),
              for (final (name, _, _) in meta.communes)
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text(name, style: zText(ZSize.title, weight: ZWeight.medium)),
                  trailing: (_useCommune || !hasPosition) && name == _commune
                      ? const Icon(Icons.check_rounded, color: ZColors.orange)
                      : null,
                  onTap: () => Navigator.pop(ctx, name),
                ),
            ],
          ),
        ),
      ),
    );
    if (picked == null) return;
    setState(() {
      if (picked.isEmpty) {
        _useCommune = false;
      } else {
        _useCommune = true;
        _commune = picked;
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final s = S.of(context);
    final meta = ref.watch(placesMetaProvider).valueOrNull;
    final position = ref.watch(positionProvider);
    final pos = position.valueOrNull;
    final locating = position.isLoading;
    // No map key in this build: the list only
    final mapOk = ref.watch(mapAvailableProvider).valueOrNull ?? false;
    final showMap = _showMap && mapOk;
    if (!locating && meta != null && !showMap) {
      final q = _query(pos);
      if (q != _loaded) WidgetsBinding.instance.addPostFrameCallback((_) => _load(q));
    }
    final here = pos != null && !_useCommune;
    final aroundLabel = here ? s.aroundMe : s.aroundCommune(_commune);
    final centre = here
        ? (pos.lat, pos.lon)
        : () {
            final c = meta?.communes.where((c) => c.$1 == _commune).firstOrNull;
            return c == null ? (-4.305, 15.305) : (c.$2, c.$3);
          }();

    final toggle = Container(
      padding: const EdgeInsets.all(3),
      decoration: BoxDecoration(color: ZColors.surface, borderRadius: BorderRadius.circular(12)),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          for (final (map, icon, label) in [(true, Icons.map_rounded, s.mapView), (false, Icons.view_list_rounded, s.listView)])
            Material(
              color: _showMap == map ? ZColors.orange : Colors.transparent,
              borderRadius: BorderRadius.circular(10),
              child: InkWell(
                borderRadius: BorderRadius.circular(10),
                onTap: () => setState(() => _showMap = map),
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                  child: Row(
                    children: [
                      Icon(icon, size: 18, color: _showMap == map ? ZColors.onOrange : ZColors.ink),
                      const SizedBox(width: 6),
                      Text(label, style: zText(ZSize.small, weight: ZWeight.semibold, color: _showMap == map ? ZColors.onOrange : ZColors.ink)),
                    ],
                  ),
                ),
              ),
            ),
        ],
      ),
    );

    final filters = meta == null
        ? const SizedBox.shrink()
        : Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              SingleChildScrollView(
                scrollDirection: Axis.horizontal,
                padding: const EdgeInsets.fromLTRB(24, 10, 24, 0),
                child: Row(
                  children: [
                    ZChip(soft: true, selected: true, label: aroundLabel, onTap: () => _pickCommune(meta, pos != null)),
                    if (!showMap)
                      for (final d in meta.distances) ...[
                        const SizedBox(width: 8),
                        ZChip(
                          soft: true,
                          selected: _radius == d,
                          label: s.withinDistance(distanceText(d)),
                          onTap: () => setState(() => _radius = d),
                        ),
                      ],
                  ],
                ),
              ),
              SingleChildScrollView(
                scrollDirection: Axis.horizontal,
                padding: const EdgeInsets.fromLTRB(24, 10, 24, 12),
                child: Row(
                  children: [
                    ZChip(label: s.allCategories, selected: _category == null, onTap: () => setState(() => _category = null)),
                    for (final (key, label) in meta.categories) ...[
                      const SizedBox(width: 8),
                      ZChip(
                        label: label,
                        selected: _category == key,
                        onTap: () => setState(() => _category = _category == key ? null : key),
                      ),
                    ],
                  ],
                ),
              ),
            ],
          );

    final Widget content;
    if (meta == null || locating) {
      content = const Center(child: CircularProgressIndicator());
    } else if (showMap) {
      content = PlacesMap(latitude: centre.$1, longitude: centre.$2, category: _category, showMyLocation: pos != null);
    } else {
      content = RefreshIndicator(
        color: ZColors.orange,
        onRefresh: () => _load(_query(pos)),
        child: CustomScrollView(
          slivers: [
            if (pos == null)
              SliverToBoxAdapter(
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(24, 0, 24, 12),
                  child: Text(s.locationOff, style: zText(ZSize.small, color: ZColors.muted)),
                ),
              ),
            if (_error != null && _places.isEmpty)
              SliverToBoxAdapter(child: ZMessage.error(_error!, () => _load(_query(pos))))
            else if (_loading && _places.isEmpty)
              const SliverToBoxAdapter(
                child: Padding(padding: EdgeInsets.all(40), child: Center(child: CircularProgressIndicator())),
              )
            else if (_places.isEmpty)
              SliverToBoxAdapter(
                child: ZMessage(icon: Icons.location_off_rounded, title: s.noPlaces, text: s.noPlacesText),
              )
            else ...[
              placesGrid(_places),
              if (_next != null)
                SliverToBoxAdapter(
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(24, 16, 24, 0),
                    child: ZButton(
                      label: s.loadMore,
                      style: ZButtonStyle.secondary,
                      height: 46,
                      loading: _loading,
                      onPressed: () => _load(_query(pos), more: true),
                    ),
                  ),
                ),
            ],
            const SliverToBoxAdapter(child: SizedBox(height: 32)),
          ],
        ),
      );
    }

    final body = Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (widget.asTab) ZPageHeader(overline: s.placesOverline, title: s.placesTitle, trailing: mapOk ? toggle : null),
        filters,
        Expanded(child: content),
      ],
    );
    return widget.asTab
        ? SafeArea(bottom: false, child: body)
        : Scaffold(
            appBar: AppBar(
              titleSpacing: 0,
              leading: const BackButton(),
              title: Text(s.placesTitle),
              actions: [if (mapOk) Padding(padding: const EdgeInsets.only(right: 16), child: toggle)],
            ),
            body: body,
          );
  }
}

/// A place in a list: category icon, name, category, commune, distance, partner badge
class PlaceRow extends StatelessWidget {
  final PlaceCard place;
  const PlaceRow({super.key, required this.place});

  @override
  Widget build(BuildContext context) {
    final s = S.of(context);
    final p = place;
    return ZCard(
      onTap: () => openPlace(context, p),
      padding: const EdgeInsets.all(14),
      child: Row(
        children: [
          SizedBox(width: 64, height: 64, child: PlaceVisual(place: p, iconSize: 26)),
          const SizedBox(width: 14),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(p.name, maxLines: 1, overflow: TextOverflow.ellipsis, style: zText(ZSize.title, weight: ZWeight.bold)),
                const SizedBox(height: 3),
                Text(
                  [p.categoryLabel, ?p.commune].join(' · '),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: zText(ZSize.small, color: ZColors.muted),
                ),
                if (p.partner) ...[
                  const SizedBox(height: 6),
                  ZPill(s.partnerBadge, color: ZColors.orange, textColor: ZColors.onOrange),
                ],
              ],
            ),
          ),
          if (p.distance != null) ...[
            const SizedBox(width: 10),
            Text(distanceText(p.distance!), style: zText(ZSize.small, weight: ZWeight.semibold, color: ZColors.orangeText)),
          ],
        ],
      ),
    );
  }
}
