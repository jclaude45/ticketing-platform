import 'dart:io' show Platform;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:share_plus/share_plus.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/theme.dart';
import '../../core/widgets.dart';
import '../discover/event_screen.dart';
import 'places_data.dart';
import 'places_screen.dart';

/// A place's page (LIE-05): name, category, address, commune, phone and links when known, its
/// upcoming events, the way there and the sources' attribution. Stored data only.
// TODO(lot N2): live hours, photos and rating (LIE-06); « Y aller » with Yango (VTC-01);
// TODO(lot N4): « Signaler une erreur » (LIE-09)
class PlaceScreen extends ConsumerWidget {
  final String placeId;
  final PlaceCard? preview;
  const PlaceScreen({super.key, required this.placeId, this.preview});

  /// The phone's maps app, with the place as destination
  static Uri directionsUri(PlaceCard p) => Platform.isIOS
      ? Uri.parse('https://maps.apple.com/?daddr=${p.latitude},${p.longitude}&q=${Uri.encodeComponent(p.name)}')
      : Uri.parse('geo:${p.latitude},${p.longitude}?q=${p.latitude},${p.longitude}(${Uri.encodeComponent(p.name)})');

  static String mapLink(PlaceCard p) => 'https://www.google.com/maps/search/?api=1&query=${p.latitude},${p.longitude}';

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = S.of(context);
    final async = ref.watch(placeProvider(placeId));
    final detail = async.valueOrNull;
    final PlaceCard? p = detail ?? preview;
    return Scaffold(
      appBar: zAppBar(s.placeTitle),
      body: p == null
          ? async.hasError
                ? ZMessage.error(async.error!, () => ref.invalidate(placeProvider(placeId)))
                : const Center(child: CircularProgressIndicator())
          : ListView(
              padding: const EdgeInsets.fromLTRB(24, 8, 24, 40),
              children: [
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Container(
                      width: 60,
                      height: 60,
                      decoration: BoxDecoration(color: ZColors.orangeSoft, borderRadius: BorderRadius.circular(18)),
                      child: Icon(placeIcon(p.category), size: 30, color: ZColors.orangeText),
                    ),
                    const SizedBox(width: 16),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(p.name, style: zText(ZSize.h1, weight: ZWeight.bold, height: 1.2)),
                          const SizedBox(height: 4),
                          Text(
                            [p.categoryLabel, ?p.commune].join(' · '),
                            style: zText(ZSize.body, color: ZColors.muted),
                          ),
                          if (p.partner) ...[
                            const SizedBox(height: 8),
                            ZPill(s.partnerBadge, color: ZColors.orange, textColor: ZColors.onOrange),
                          ],
                        ],
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 20),
                Row(
                  children: [
                    Expanded(
                      child: _Action(
                        icon: Icons.directions_rounded,
                        label: s.directions,
                        onTap: () => launchUrl(directionsUri(p), mode: LaunchMode.externalApplication),
                      ),
                    ),
                    const SizedBox(width: 10),
                    if (detail?.phone != null) ...[
                      Expanded(
                        child: _Action(
                          icon: Icons.call_rounded,
                          label: s.call,
                          onTap: () => launchUrl(Uri.parse('tel:${detail!.phone}')),
                        ),
                      ),
                      const SizedBox(width: 10),
                    ],
                    Expanded(
                      child: _Action(
                        icon: Icons.ios_share_rounded,
                        label: s.share,
                        onTap: () => SharePlus.instance.share(ShareParams(text: s.sharePlaceText(p.name, mapLink(p)))),
                      ),
                    ),
                  ],
                ),
                if (detail != null) ...[
                  if (detail.address != null || detail.website != null || detail.socials.isNotEmpty) ...[
                    const SizedBox(height: 20),
                    ZCard(
                      padding: const EdgeInsets.symmetric(vertical: 4),
                      child: Column(
                        children: [
                          if (detail.address != null)
                            _Line(icon: Icons.place_outlined, text: detail.address!),
                          if (detail.phone != null)
                            _Line(icon: Icons.call_outlined, text: Fmt.phone(detail.phone!), onTap: () => launchUrl(Uri.parse('tel:${detail.phone}'))),
                          if (detail.website != null)
                            _Line(icon: Icons.language_rounded, text: s.website, onTap: () => _open(detail.website!)),
                          for (final e in detail.socials.entries)
                            _Line(icon: Icons.link_rounded, text: _social(e.key, e.value), onTap: () => _open(e.value)),
                        ],
                      ),
                    ),
                  ],
                  ZSection(s.upcomingHere, padding: const EdgeInsets.fromLTRB(0, 28, 0, 12)),
                  if (detail.events.isEmpty)
                    Text(s.noEventsHere, style: zText(ZSize.body, color: ZColors.muted))
                  else
                    for (final e in detail.events) ...[
                      ZCard(
                        onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => EventScreen(eventId: e.id))),
                        padding: const EdgeInsets.all(14),
                        child: Row(
                          children: [
                            Icon(Icons.event_rounded, color: ZColors.orangeText),
                            const SizedBox(width: 12),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(e.name, style: zText(ZSize.title, weight: ZWeight.bold)),
                                  const SizedBox(height: 2),
                                  Text(Fmt.dayLongTime(e.start), style: zText(ZSize.small, color: ZColors.muted)),
                                ],
                              ),
                            ),
                            Icon(Icons.chevron_right_rounded, color: ZColors.muted),
                          ],
                        ),
                      ),
                      const SizedBox(height: 10),
                    ],
                  if (detail.sources.isNotEmpty) ...[
                    const SizedBox(height: 28),
                    Text(
                      detail.sources.map((x) => x.attribution).join('\n'),
                      style: zText(ZSize.caption, color: ZColors.muted, height: 1.5),
                    ),
                  ],
                ] else if (async.hasError)
                  Padding(
                    padding: const EdgeInsets.only(top: 24),
                    child: ZMessage.error(async.error!, () => ref.invalidate(placeProvider(placeId))),
                  ),
              ],
            ),
    );
  }

  static Future<void> _open(String url) async {
    final uri = Uri.tryParse(url.startsWith('http') ? url : 'https://$url');
    if (uri != null) await launchUrl(uri, mode: LaunchMode.externalApplication);
  }

  /// The network's name, from the key or else from the link itself
  static String _social(String key, String url) {
    final k = '$key ${url.toLowerCase()}';
    if (k.contains('facebook')) return 'Facebook';
    if (k.contains('instagram')) return 'Instagram';
    if (k.contains('tiktok')) return 'TikTok';
    if (k.contains('youtube')) return 'YouTube';
    if (k.contains('linkedin')) return 'LinkedIn';
    if (k.contains('twitter') || k.contains('x.com') || key == 'x') return 'X';
    return Uri.tryParse(url)?.host.replaceFirst('www.', '') ?? url;
  }
}

class _Action extends StatelessWidget {
  final IconData icon;
  final String label;
  final VoidCallback onTap;
  const _Action({required this.icon, required this.label, required this.onTap});

  @override
  Widget build(BuildContext context) => ZCard(
    color: ZColors.surface,
    onTap: onTap,
    padding: const EdgeInsets.symmetric(vertical: 14),
    child: Column(
      children: [
        Icon(icon, color: ZColors.ink),
        const SizedBox(height: 6),
        Text(label, maxLines: 1, overflow: TextOverflow.ellipsis, style: zText(ZSize.small, weight: ZWeight.semibold)),
      ],
    ),
  );
}

class _Line extends StatelessWidget {
  final IconData icon;
  final String text;
  final VoidCallback? onTap;
  const _Line({required this.icon, required this.text, this.onTap});

  @override
  Widget build(BuildContext context) => ListTile(
    onTap: onTap,
    leading: Icon(icon, color: ZColors.muted),
    title: Text(text, style: zText(ZSize.body, color: onTap != null ? ZColors.orangeText : ZColors.text)),
  );
}
