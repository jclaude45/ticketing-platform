import 'package:flutter/material.dart';

import '../../../../core/constants/colors.dart';
import '../../../../core/di/injection_container.dart';
import '../../../../shared/widgets/zc_widgets.dart';
import '../../../merch/data/merch_pickup.dart';
import '../../../bibs/data/bib_pickup.dart';
import '../../../merch/presentation/merch_pickup_screen.dart';
import '../../../scanner/presentation/screens/scanner_screen.dart';

/// Stand: hand over the shop orders paid online (QR of the order or its code), and on a race
/// the runners' bibs (their pickup QR).
class GuichetTab extends StatefulWidget {
  final String eventId;

  /// A running race: the bib pickup desk comes first
  final bool isRace;

  /// The tab is on screen: its drawing plays each time it is opened
  final bool active;

  const GuichetTab({super.key, required this.eventId, this.active = true, this.isRace = false});

  @override
  State<GuichetTab> createState() => _GuichetTabState();
}

class _GuichetTabState extends State<GuichetTab> {
  bool _busy = false;
  bool _downloading = false;
  int? _runnersOnPhone;

  @override
  void initState() {
    super.initState();
    if (widget.isRace) _countRunners();
  }

  @override
  void didUpdateWidget(covariant GuichetTab old) {
    super.didUpdateWidget(old);
    if (widget.isRace && (!old.isRace || (widget.active && !old.active))) _countRunners();
  }

  Future<void> _countRunners() async {
    final repo = getIt<BibRepository>();
    final n = await repo.hasPack(widget.eventId) ? await repo.runnersOnPhone(widget.eventId) : null;
    if (mounted) setState(() => _runnersOnPhone = n);
  }

  /// The race's runners on the phone, for the desk without network
  Future<void> _downloadRunners() async {
    setState(() => _downloading = true);
    try {
      await getIt<BibRepository>().downloadPack(widget.eventId);
      await _countRunners();
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
    } finally {
      if (mounted) setState(() => _downloading = false);
    }
  }

  Future<void> _typeCode() async {
    final controller = TextEditingController();
    final code = await showDialog<String>(
      context: context,
      builder: (ctx) => AlertDialog(
        backgroundColor: AppColors.page,
        title: Text('Code de la commande', style: zcText(ZcSize.h3, weight: ZcWeight.bold)),
        content: ZcTextField(
          controller: controller,
          hint: 'B-XXXXXX',
          textCapitalization: TextCapitalization.characters,
          onSubmitted: (v) => Navigator.pop(ctx, v),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: Text('Annuler', style: zcText(ZcSize.body, color: AppColors.grey))),
          TextButton(
            onPressed: () => Navigator.pop(ctx, controller.text),
            child: Text('Rechercher', style: zcText(ZcSize.body, weight: ZcWeight.medium)),
          ),
        ],
      ),
    );
    if (code == null || code.trim().isEmpty || !mounted) return;
    setState(() => _busy = true);
    try {
      final order = await getIt<MerchRepository>().lookup(widget.eventId, code: code.trim());
      if (!mounted) return;
      await Navigator.push(context, MaterialPageRoute(builder: (_) => MerchPickupScreen(eventId: widget.eventId, order: order)));
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      bottom: false,
      child: ZcFillScroll(
        crossAxisAlignment: CrossAxisAlignment.center,
        children: [
          const Spacer(),
          const SizedBox(height: 40),
          ZcAnimatedIllustration('colis_localisation', height: 156, active: widget.active),
          const SizedBox(height: 44),
          if (widget.isRace) ...[
            Text('Retrait des dossards', textAlign: TextAlign.center, style: zcText(ZcSize.h1, weight: ZcWeight.bold, height: 1.2)),
            const SizedBox(height: 14),
            Text(
              'Scannez le QR de retrait du coureur : nom, épreuve, dossard, t-shirt et certificat s\'affichent, puis « Remis ».',
              textAlign: TextAlign.center,
              style: zcText(ZcSize.body, color: AppColors.grey, height: 1.5),
            ),
            const SizedBox(height: 28),
            SizedBox(
              width: double.infinity,
              child: ZcButton(
                label: 'Scanner un coureur',
                onPressed: () => Navigator.pushNamed(context, '/scanner', arguments: ScannerArgs(widget.eventId, mode: ScanMode.bibs))
                    .then((_) => _countRunners()),
              ),
            ),
            const SizedBox(height: 8),
            TextButton(
              onPressed: _downloading ? null : _downloadRunners,
              child: _downloading
                  ? SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2, color: AppColors.ink))
                  : Text(
                      _runnersOnPhone == null
                          ? 'Télécharger la liste pour travailler sans réseau'
                          : '$_runnersOnPhone coureur(s) sur le téléphone · mettre à jour',
                      textAlign: TextAlign.center,
                      style: zcText(ZcSize.body, weight: ZcWeight.medium),
                    ),
            ),
            const SizedBox(height: 40),
          ],
          Text(
            'Retrait boutique',
            textAlign: TextAlign.center,
            style: zcText(widget.isRace ? ZcSize.h3 : ZcSize.h1, weight: ZcWeight.bold, height: 1.2),
          ),
          const SizedBox(height: 14),
          Text(
            'Scannez le QR code de la commande, ou saisissez son code, pour remettre les articles achetés en ligne.',
            textAlign: TextAlign.center,
            style: zcText(ZcSize.body, color: AppColors.grey, height: 1.5),
          ),
          const SizedBox(height: 28),
          SizedBox(
            width: double.infinity,
            child: ZcButton(
              label: 'Scanner une commande',
              onPressed: () => Navigator.pushNamed(context, '/scanner', arguments: ScannerArgs(widget.eventId, mode: ScanMode.merch)),
            ),
          ),
          const SizedBox(height: 8),
          TextButton(
            onPressed: _busy ? null : _typeCode,
            child: _busy
                ? SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2, color: AppColors.ink))
                : Text('Saisir un code', style: zcText(ZcSize.body, weight: ZcWeight.medium)),
          ),
          const Spacer(),
          const SizedBox(height: 24),
        ],
      ),
    );
  }
}
