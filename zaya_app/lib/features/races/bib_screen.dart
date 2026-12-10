import 'package:flutter/material.dart';
import 'package:qr_flutter/qr_flutter.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/config.dart';
import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/theme.dart';
import '../../core/widgets.dart';
import 'races_data.dart';

/// Short status of a registration (wallet card, bib header)
String registrationStatus(S s, MyRegistration r) => switch (r.status) {
  'TRANSFERRED' => s.statusTransferred,
  'DEFERRED' => s.statusDeferred,
  'PENDING_PAYMENT' => s.statusPendingPayment,
  _ => r.checkedInAt != null ? s.pickedUp : r.upcoming ? s.statusValid : s.statusPast,
};

/// « Mon dossard »: the bib number, the race, the pickup QR (drawn on the phone, works
/// offline), what is left to do and, after the race, the result
class BibScreen extends StatelessWidget {
  final MyRegistration registration;
  const BibScreen({super.key, required this.registration});

  @override
  Widget build(BuildContext context) {
    final s = S.of(context);
    final r = registration;
    // White with dark ink in dark mode too, like the tickets: scanners read it best
    const ink = Color(0xFF2A231E);
    const muted = Color(0xFF8A817A);
    Widget field(String label, String value) => Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(label, style: zText(ZSize.caption, color: muted)),
        const SizedBox(height: 4),
        Text(value, style: zText(ZSize.title, weight: ZWeight.bold, color: ink)),
      ],
    );
    final todo = <String>[
      if (r.upcoming && r.certificate != null) s.certificate(r.certificate!),
      if (r.upcoming && r.filesMissing > 0) s.filesToSend(r.filesMissing),
      if (r.transferTo != null) s.transferPending(r.transferTo!),
    ];

    return Scaffold(
      appBar: zAppBar(s.bibTitle),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(24, 0, 24, 32),
        children: [
          ClipRRect(
            borderRadius: BorderRadius.circular(22),
            child: ColoredBox(
              color: Colors.white,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Container(
                    color: ZColors.ticketHead,
                    padding: const EdgeInsets.fromLTRB(20, 16, 20, 18),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          '${s.bibWord.toUpperCase()} · ${r.raceName.toUpperCase()}',
                          style: zText(ZSize.caption, weight: ZWeight.semibold, color: const Color(0xFFFFB061))
                              .copyWith(letterSpacing: 0.5),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          r.bibNumber == null ? s.bibPending : '${r.bibNumber}',
                          style: r.bibNumber == null
                              ? zText(ZSize.h2, weight: ZWeight.bold, color: Colors.white)
                              : zText(56, weight: ZWeight.bold, color: Colors.white, height: 1.1),
                        ),
                      ],
                    ),
                  ),
                  Padding(
                    padding: const EdgeInsets.fromLTRB(20, 18, 20, 20),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        field(s.runner, r.runnerName),
                        const SizedBox(height: 14),
                        Row(
                          children: [
                            Expanded(child: field(s.start, Fmt.dayLongYear(r.startAt))),
                            field(s.time, Fmt.time(r.startAt)),
                          ],
                        ),
                        const SizedBox(height: 14),
                        field(s.place, [r.eventName, r.city].where((p) => p.isNotEmpty).join(', ')),
                        if (r.tshirtSize != null) ...[
                          const SizedBox(height: 14),
                          field(s.tshirt, r.tshirtSize!),
                        ],
                        const SizedBox(height: 18),
                        const Divider(color: Color(0xFFEAE2DA)),
                        const SizedBox(height: 18),
                        if (r.qr != null && r.checkedInAt == null) ...[
                          Center(
                            child: SizedBox(
                              width: 220,
                              height: 220,
                              child: QrImageView(
                                data: r.qr!,
                                errorCorrectionLevel: QrErrorCorrectLevel.M,
                                padding: EdgeInsets.zero,
                                backgroundColor: Colors.white,
                                eyeStyle: const QrEyeStyle(eyeShape: QrEyeShape.square, color: Colors.black),
                                dataModuleStyle: const QrDataModuleStyle(
                                  dataModuleShape: QrDataModuleShape.square,
                                  color: Colors.black,
                                ),
                              ),
                            ),
                          ),
                          const SizedBox(height: 14),
                          Container(
                            padding: const EdgeInsets.symmetric(vertical: 11, horizontal: 10),
                            decoration: BoxDecoration(
                              color: const Color(0xFFFFF2E8),
                              borderRadius: BorderRadius.circular(12),
                            ),
                            child: Text(
                              s.pickupQrNote,
                              textAlign: TextAlign.center,
                              style: zText(ZSize.small, weight: ZWeight.semibold, color: const Color(0xFFB45309)),
                            ),
                          ),
                        ] else
                          Column(
                            children: [
                              Icon(
                                r.checkedInAt != null ? Icons.check_circle_rounded : Icons.info_outline_rounded,
                                size: 48,
                                color: r.checkedInAt != null ? ZColors.green : muted,
                              ),
                              const SizedBox(height: 8),
                              Text(
                                registrationStatus(s, r),
                                style: zText(ZSize.h2, weight: ZWeight.bold, color: ink),
                              ),
                              if (r.checkedInAt != null)
                                Text(Fmt.dayTime(r.checkedInAt!), style: zText(ZSize.body, color: muted)),
                            ],
                          ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
          if (r.resultStatus != null) ...[
            const SizedBox(height: 22),
            Text(s.resultTitle, style: zText(ZSize.h2, weight: ZWeight.bold)),
            const SizedBox(height: 10),
            ZCard(
              child: Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          r.resultStatus == 'FINISHED' && r.resultTime != null ? r.resultTime! : s.resultStatus(r.resultStatus!),
                          style: zText(ZSize.display, weight: ZWeight.bold),
                        ),
                        if (r.resultStatus == 'FINISHED' && r.overallRank != null)
                          Text(s.rank(r.overallRank!), style: zText(ZSize.body, color: ZColors.muted)),
                      ],
                    ),
                  ),
                  Icon(Icons.emoji_events_rounded, size: 34, color: ZColors.orange),
                ],
              ),
            ),
          ],
          if (todo.isNotEmpty) ...[
            const SizedBox(height: 22),
            Text(s.toDo, style: zText(ZSize.h2, weight: ZWeight.bold)),
            const SizedBox(height: 10),
            for (final t in todo) ...[
              ZCard(
                color: ZColors.orangeSoft,
                child: Row(
                  children: [
                    Icon(Icons.assignment_late_outlined, color: ZColors.orangeText),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Text(t, style: zText(ZSize.body, weight: ZWeight.semibold, color: ZColors.orangeText)),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 8),
            ],
            if (r.certificateNote != null && r.certificate == 'REJECTED')
              Padding(
                padding: const EdgeInsets.only(top: 2, bottom: 8),
                child: Text(r.certificateNote!, style: zText(ZSize.small, color: ZColors.muted, height: 1.45)),
              ),
          ],
          if (r.upcoming) ...[
            const SizedBox(height: 22),
            Text(s.manageOnWeb, style: zText(ZSize.small, color: ZColors.muted, height: 1.5)),
            const SizedBox(height: 12),
            ZButton(
              label: s.openWeb,
              style: ZButtonStyle.secondary,
              onPressed: () => launchUrl(Uri.parse(AppConfig.myRegistrationsUrl), mode: LaunchMode.externalApplication),
            ),
          ],
        ],
      ),
    );
  }
}
