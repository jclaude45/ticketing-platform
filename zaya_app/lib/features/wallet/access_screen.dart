import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:qr_flutter/qr_flutter.dart';

import '../../core/format.dart';
import '../../core/rotating_qr.dart';
import '../../core/i18n.dart';
import '../../core/theme.dart';
import '../../core/widgets.dart';
import 'transfer_screen.dart';
import 'wallet_data.dart';

/// « Mes accès »: the tickets of one event, each with its QR drawn on the phone (works offline)
class AccessScreen extends StatelessWidget {
  final List<WalletTicket> tickets;
  const AccessScreen({super.key, required this.tickets});

  @override
  Widget build(BuildContext context) {
    final s = S.of(context);
    return Scaffold(
      appBar: zAppBar(s.accessTitle),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(24, 0, 24, 32),
        children: [
          Text(s.accessSubtitle, style: zText(ZSize.body, color: ZColors.muted)),
          const SizedBox(height: 18),
          for (final t in tickets) ...[
            _TicketCard(ticket: t),
            if (t.qr != null) ...[
              const SizedBox(height: 10),
              _SmsCopyButton(ticket: t),
            ],
            if (t.transferable && t.qr != null) ...[
              const SizedBox(height: 10),
              ZButton(
                height: 46,
                label: s.transferTicket,
                style: ZButtonStyle.outline,
                onPressed: () => _transfer(context, t),
              ),
            ],
            const SizedBox(height: 22),
          ],
        ],
      ),
    );
  }
}

/// Opens the transfer; once given, back to the wallet with a word saying so
Future<void> _transfer(BuildContext context, WalletTicket t) async {
  final messenger = ScaffoldMessenger.of(context);
  final nav = Navigator.of(context);
  final s = S.of(context);
  final name = await nav.push<String>(MaterialPageRoute(builder: (_) => TransferScreen(ticket: t)));
  if (name == null) return;
  nav.pop();
  messenger.showSnackBar(SnackBar(content: Text(s.transferred(name))));
}

class _TicketCard extends StatelessWidget {
  final WalletTicket ticket;
  const _TicketCard({required this.ticket});

  @override
  Widget build(BuildContext context) {
    final s = S.of(context);
    final t = ticket;
    // The ticket stays white with dark ink in dark mode too: scanners read it best that way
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
    return ClipRRect(
      borderRadius: BorderRadius.circular(22),
      child: ColoredBox(
        color: Colors.white,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Container(
              color: ZColors.ticketHead,
              padding: const EdgeInsets.fromLTRB(20, 16, 20, 16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    s.namedTicket,
                    style: zText(ZSize.caption, weight: ZWeight.semibold, color: const Color(0xFFFFB061))
                        .copyWith(letterSpacing: 0.5),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    t.category.toUpperCase(),
                    style: zText(ZSize.h2, weight: ZWeight.bold, color: Colors.white),
                  ),
                ],
              ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 18, 20, 20),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    children: [
                      Expanded(child: field(s.date, Fmt.dayLongYear(t.start))),
                      field(s.time, Fmt.time(t.start)),
                    ],
                  ),
                  const SizedBox(height: 14),
                  field(s.place, [t.venue, t.city].where((p) => p.isNotEmpty).join(', ')),
                  if (t.holderName != null) ...[
                    const SizedBox(height: 14),
                    field(s.holder, t.holderName!),
                  ],
                  const SizedBox(height: 18),
                  const Divider(color: Color(0xFFEAE2DA)),
                  const SizedBox(height: 18),
                  if (t.qr != null && t.rotationKey != null)
                    _LiveQr(ticket: t)
                  else if (t.qr != null)
                    Center(child: _Qr(data: t.qr!))
                  else
                    Column(
                      children: [
                        Icon(
                          t.status == 'USED' ? Icons.check_circle_rounded : Icons.block_rounded,
                          size: 52,
                          color: t.status == 'USED' ? ZColors.green : ZColors.red,
                        ),
                        const SizedBox(height: 8),
                        Text(
                          t.status == 'USED' ? s.statusUsed : s.statusCancelled,
                          style: zText(ZSize.h2, weight: ZWeight.bold, color: ink),
                        ),
                        if (t.status == 'USED' && t.checkedInAt != null)
                          Text(Fmt.dayTime(t.checkedInAt!), style: zText(ZSize.body, color: muted)),
                        const SizedBox(height: 6),
                        Text(
                          s.qrNotShown,
                          textAlign: TextAlign.center,
                          style: zText(ZSize.small, color: muted),
                        ),
                      ],
                    ),
                  const SizedBox(height: 12),
                  Text(
                    t.serial,
                    textAlign: TextAlign.center,
                    style: zText(ZSize.small, weight: ZWeight.medium, color: muted).copyWith(letterSpacing: 0.6),
                  ),
                  if (t.qr != null && t.rotationKey == null) ...[
                    const SizedBox(height: 14),
                    Container(
                      padding: const EdgeInsets.symmetric(vertical: 11),
                      decoration: BoxDecoration(
                        color: const Color(0xFFFFF2E8),
                        borderRadius: BorderRadius.circular(12),
                      ),
                      child: Text(
                        s.qrNote,
                        textAlign: TextAlign.center,
                        style: zText(ZSize.small, weight: ZWeight.semibold, color: const Color(0xFFB45309)),
                      ),
                    ),
                  ],
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _Qr extends StatelessWidget {
  final String data;
  const _Qr({required this.data});

  @override
  Widget build(BuildContext context) => SizedBox(
    width: 240,
    height: 240,
    child: QrImageView(
      // The content, readable by the walkthroughs (integration_test)
      key: ValueKey('qr:$data'),
      data: data,
      errorCorrectionLevel: QrErrorCorrectLevel.M,
      padding: EdgeInsets.zero,
      backgroundColor: Colors.white,
      eyeStyle: const QrEyeStyle(eyeShape: QrEyeShape.square, color: Colors.black),
      dataModuleStyle: const QrDataModuleStyle(dataModuleShape: QrDataModuleShape.square, color: Colors.black),
    ),
  );
}

/// The QR of an « app only » event: a new code every 30 seconds (worked out on the phone, so
/// offline too), with the time left drawn below. A screenshot is refused at the door.
class _LiveQr extends StatefulWidget {
  final WalletTicket ticket;
  const _LiveQr({required this.ticket});

  @override
  State<_LiveQr> createState() => _LiveQrState();
}

class _LiveQrState extends State<_LiveQr> {
  Timer? _timer;

  @override
  void initState() {
    super.initState();
    _timer = Timer.periodic(const Duration(seconds: 1), (_) => setState(() {}));
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final s = S.of(context);
    final t = widget.ticket;
    final step = t.rotationStep;
    final left = RotatingQr.secondsLeft(step);
    const orange = Color(0xFFB45309);
    return Column(
      children: [
        Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Container(
              width: 8,
              height: 8,
              decoration: BoxDecoration(
                color: left.isEven ? ZColors.green : ZColors.green.withValues(alpha: 0.35),
                shape: BoxShape.circle,
              ),
            ),
            const SizedBox(width: 8),
            Text(s.liveQr, style: zText(ZSize.small, weight: ZWeight.bold, color: const Color(0xFF15703F))),
          ],
        ),
        const SizedBox(height: 12),
        _Qr(data: RotatingQr.content(t.qr!, t.rotationKey!, step)),
        const SizedBox(height: 14),
        SizedBox(
          width: 240,
          child: ClipRRect(
            borderRadius: BorderRadius.circular(4),
            child: LinearProgressIndicator(
              value: left / step,
              minHeight: 6,
              color: ZColors.orange,
              backgroundColor: const Color(0xFFF1ECE7),
            ),
          ),
        ),
        const SizedBox(height: 6),
        Text(s.nextCode(left), style: zText(ZSize.small, weight: ZWeight.semibold, color: orange)),
        const SizedBox(height: 12),
        Container(
          padding: const EdgeInsets.symmetric(vertical: 11, horizontal: 12),
          decoration: BoxDecoration(color: const Color(0xFFFFF2E8), borderRadius: BorderRadius.circular(12)),
          child: Text(
            s.liveQrNote,
            textAlign: TextAlign.center,
            style: zText(ZSize.small, weight: ZWeight.semibold, color: orange, height: 1.4),
          ),
        ),
      ],
    );
  }
}

/// A copy of the ticket by SMS to the account's number: its link opens on any phone
class _SmsCopyButton extends ConsumerStatefulWidget {
  final WalletTicket ticket;
  const _SmsCopyButton({required this.ticket});

  @override
  ConsumerState<_SmsCopyButton> createState() => _SmsCopyButtonState();
}

class _SmsCopyButtonState extends ConsumerState<_SmsCopyButton> {
  var _busy = false;

  Future<void> _send() async {
    final s = S.of(context);
    final messenger = ScaffoldMessenger.of(context);
    setState(() => _busy = true);
    final r = await ref.read(walletProvider.notifier).sendBySms(widget.ticket.id);
    if (!mounted) return;
    setState(() => _busy = false);
    messenger.showSnackBar(SnackBar(
      content: Text(r.error?.message ?? s.smsCopySent(Fmt.phone(r.sentTo ?? ''))),
    ));
  }

  @override
  Widget build(BuildContext context) => ZButton(
    height: 46,
    label: S.of(context).smsCopy,
    style: ZButtonStyle.secondary,
    loading: _busy,
    onPressed: _send,
  );
}
