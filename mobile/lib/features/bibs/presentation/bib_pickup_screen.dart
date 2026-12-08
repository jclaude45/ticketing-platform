import 'package:flutter/material.dart';

import '../../../core/constants/colors.dart';
import '../../../core/di/injection_container.dart';
import '../../../core/feedback/scan_feedback.dart';
import '../../../core/utils/date_utils.dart';
import '../../../shared/widgets/zc_result.dart';
import '../../../shared/widgets/zc_widgets.dart';
import '../data/bib_pickup.dart';

/// A runner found at the bib pickup desk: their record, then « Remis » once the bib is given.
/// Refused while the medical certificate is not validated; a bib already taken shows when.
class BibPickupScreen extends StatefulWidget {
  final String eventId;
  final BibPickup runner;

  const BibPickupScreen({super.key, required this.eventId, required this.runner});

  @override
  State<BibPickupScreen> createState() => _BibPickupScreenState();
}

class _BibPickupScreenState extends State<BibPickupScreen> {
  late BibPickup _runner = widget.runner;
  bool _busy = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _runner.canHandOver ? ScanFeedback.instance.accepted() : ScanFeedback.instance.refused();
  }

  Future<void> _handOver() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final updated = await getIt<BibRepository>().handOver(widget.eventId, _runner);
      updated.handedNow ? ScanFeedback.instance.accepted() : ScanFeedback.instance.refused();
      setState(() => _runner = updated);
    } catch (e) {
      ScanFeedback.instance.refused();
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final r = _runner;
    final Color color;
    final IconData icon;
    final String title;
    if (r.handedNow) {
      (color, icon, title) = (AppColors.validGreen, Icons.check_rounded, 'Dossard remis');
    } else if (r.canHandOver) {
      (color, icon, title) = (AppColors.eventCard, Icons.directions_run_rounded, 'À remettre');
    } else {
      (color, icon, title) = (AppColors.usedRed, Icons.do_not_disturb_rounded, 'Ne pas remettre');
    }
    final refusal = !r.canHandOver && !r.handedNow && r.refusal != null
        ? (r.checkedInAt != null && r.refusal == 'Dossard déjà retiré'
            ? 'Dossard déjà retiré le ${AppDateUtils.formatDateTime(r.checkedInAt!)}'
            : r.refusal!)
        : null;
    final canGive = r.canHandOver && !r.handedNow;

    return ZcResultView(
      color: color,
      icon: icon,
      title: title,
      subtitle: r.bibNumber != null ? 'Dossard n° ${r.bibNumber}' : r.name,
      details: [
        (label: 'Coureur', value: r.name),
        (label: 'Épreuve', value: r.race),
        if (r.tshirtSize != null) (label: 'T-shirt', value: r.tshirtSize!),
        if (r.certificateRequired) (label: 'Certificat', value: r.certificateLabel),
      ],
      notice: _error ?? refusal,
      footer: r.offline
          ? Text(
              r.handedNow ? 'Sans réseau : la remise sera envoyée dès le retour du réseau.' : 'Sans réseau : vérifié sur la liste du téléphone.',
              textAlign: TextAlign.center,
              style: zcText(ZcSize.small, color: AppColors.grey),
            )
          : null,
      buttonLabel: canGive ? 'Remis' : 'Scanner le coureur suivant',
      buttonLoading: _busy,
      onButton: canGive ? _handOver : null,
    );
  }
}
