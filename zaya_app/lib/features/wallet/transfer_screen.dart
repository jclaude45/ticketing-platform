import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/theme.dart';
import '../../core/widgets.dart';
import 'wallet_data.dart';

/// Gives a ticket to someone else: their name and number, then a last confirmation. Pops with
/// the new holder's name once done.
class TransferScreen extends ConsumerStatefulWidget {
  final WalletTicket ticket;
  const TransferScreen({super.key, required this.ticket});

  @override
  ConsumerState<TransferScreen> createState() => _TransferScreenState();
}

class _TransferScreenState extends ConsumerState<TransferScreen> {
  final _name = TextEditingController();
  final _phone = TextEditingController();
  var _busy = false;
  String? _error;

  @override
  void dispose() {
    _name.dispose();
    _phone.dispose();
    super.dispose();
  }

  Future<void> _transfer() async {
    final s = S.of(context);
    setState(() => _error = null);
    final name = _name.text.trim().replaceAll(RegExp(r'\s+'), ' ');
    final digits = _phone.text.replaceAll(RegExp(r'\D'), '');
    if (name.length < 2) return setState(() => _error = s.missing(s.recipientName));
    if (digits.length < 9) return setState(() => _error = s.missing(s.recipientPhone));
    final phone = ZPhoneField.international(_phone.text);
    final shown = Fmt.phone(phone);

    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        backgroundColor: ZColors.card,
        title: Text(s.transferTitle, style: zText(ZSize.h2, weight: ZWeight.bold)),
        content: Text(s.transferConfirm(name, shown), style: zText(ZSize.body, height: 1.5)),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: Text(s.cancel, style: zText(ZSize.body, weight: ZWeight.semibold, color: ZColors.muted)),
          ),
          TextButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: Text(s.transferAction, style: zText(ZSize.body, weight: ZWeight.bold, color: ZColors.orangeText)),
          ),
        ],
      ),
    );
    if (ok != true || !mounted) return;

    setState(() {
      _busy = true;
      _error = null;
    });
    final err = await ref.read(walletProvider.notifier).transfer(widget.ticket.id, phone: phone, name: name);
    if (!mounted) return;
    if (err != null) {
      setState(() {
        _busy = false;
        _error = err.message;
      });
      return;
    }
    Navigator.of(context).pop(name);
  }

  @override
  Widget build(BuildContext context) {
    final s = S.of(context);
    final t = widget.ticket;
    return Scaffold(
      appBar: zAppBar(s.transferTitle),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(24, 4, 24, 24),
        children: [
          ZCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(t.eventName, style: zText(ZSize.h3, weight: ZWeight.bold, height: 1.25)),
                const SizedBox(height: 4),
                Text(
                  '${t.category} · ${Fmt.dayLongYear(t.start)} · ${t.serial}',
                  style: zText(ZSize.small, color: ZColors.muted, height: 1.4),
                ),
              ],
            ),
          ),
          const SizedBox(height: 18),
          Text(s.transferText, style: zText(ZSize.body, color: ZColors.muted, height: 1.5)),
          const SizedBox(height: 22),
          ZLabel(s.recipientName),
          TextField(
            controller: _name,
            textCapitalization: TextCapitalization.words,
            textInputAction: TextInputAction.next,
            inputFormatters: [LengthLimitingTextInputFormatter(80)],
            cursorColor: ZColors.orange,
            style: zText(ZSize.title),
            decoration: InputDecoration(hintText: s.recipientNameHint),
          ),
          const SizedBox(height: 16),
          ZLabel(s.recipientPhone),
          ZPhoneField(controller: _phone, onSubmitted: (_) => _transfer()),
          const SizedBox(height: 18),
          Container(
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(color: ZColors.orangeSoft, borderRadius: BorderRadius.circular(14)),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Icon(Icons.info_outline_rounded, size: 20, color: ZColors.orangeText),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                    s.transferWarning,
                    style: zText(ZSize.small, weight: ZWeight.semibold, color: ZColors.orangeText, height: 1.45),
                  ),
                ),
              ],
            ),
          ),
          if (_error != null) ...[
            const SizedBox(height: 14),
            Text(_error!, style: zText(ZSize.body, color: ZColors.red, height: 1.4)),
          ],
        ],
      ),
      bottomNavigationBar: SafeArea(
        top: false,
        minimum: const EdgeInsets.fromLTRB(24, 12, 24, 12),
        child: ZButton(label: s.transferAction, loading: _busy, onPressed: _transfer),
      ),
    );
  }
}
