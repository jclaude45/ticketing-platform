import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/i18n.dart';
import '../../core/theme.dart';
import '../../core/widgets.dart';
import 'places_data.dart';

/// « Sources des données » (LIE-10): where the places come from, with each licence's attribution
class SourcesScreen extends ConsumerWidget {
  const SourcesScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = S.of(context);
    final meta = ref.watch(placesMetaProvider).valueOrNull;
    return Scaffold(
      appBar: zAppBar(s.dataSources),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(24, 8, 24, 40),
        children: [
          Text(s.dataSourcesText, style: zText(ZSize.body, color: ZColors.muted, height: 1.5)),
          const SizedBox(height: 18),
          for (final src in meta?.sources ?? const <DataSource>[]) ...[
            ZCard(
              onTap: () => launchUrl(Uri.parse(src.url), mode: LaunchMode.externalApplication),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(src.label, style: zText(ZSize.title, weight: ZWeight.bold)),
                  const SizedBox(height: 4),
                  Text(src.license, style: zText(ZSize.small, weight: ZWeight.semibold, color: ZColors.orangeText)),
                  const SizedBox(height: 8),
                  Text(src.attribution, style: zText(ZSize.small, color: ZColors.muted, height: 1.5)),
                ],
              ),
            ),
            const SizedBox(height: 10),
          ],
        ],
      ),
    );
  }
}
