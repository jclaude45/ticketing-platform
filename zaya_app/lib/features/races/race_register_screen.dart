import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/api/api_exception.dart';
import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../core/widgets.dart';
import '../discover/events_data.dart';
import '../purchase/choose_screen.dart';
import '../purchase/payment_screen.dart';
import 'races_data.dart';

/// Countries most runners come from (as on zaya.live); any other one by its 2-letter code
const _countries = [
  ('CD', 'RD Congo'), ('CG', 'Congo-Brazzaville'), ('AO', 'Angola'), ('CM', 'Cameroun'),
  ('CF', 'Centrafrique'), ('RW', 'Rwanda'), ('BI', 'Burundi'), ('UG', 'Ouganda'),
  ('TZ', 'Tanzanie'), ('KE', 'Kenya'), ('ET', 'Éthiopie'), ('ZM', 'Zambie'),
  ('ZA', 'Afrique du Sud'), ('GA', 'Gabon'), ('CI', 'Côte d’Ivoire'), ('SN', 'Sénégal'),
  ('ML', 'Mali'), ('MA', 'Maroc'), ('NG', 'Nigeria'), ('GH', 'Ghana'), ('FR', 'France'),
  ('BE', 'Belgique'), ('CH', 'Suisse'), ('GB', 'Royaume-Uni'), ('US', 'États-Unis'),
  ('CA', 'Canada'), ('CN', 'Chine'), ('LB', 'Liban'), ('IN', 'Inde'),
];

String _km(double km) =>
    '${km == km.roundToDouble() ? km.toStringAsFixed(0) : km.toStringAsFixed(km * 10 == (km * 10).roundToDouble() ? 1 : 3).replaceAll('.', ',')} km';

/// A race on the event page and in the registration: distance, start, price, places left
class RaceTile extends StatelessWidget {
  final Race race;
  final String currency;
  final bool selected;
  final VoidCallback? onTap;

  const RaceTile({super.key, required this.race, required this.currency, this.selected = false, this.onTap});

  @override
  Widget build(BuildContext context) {
    final s = S.of(context);
    final r = race;
    final available = r.open && !r.full;
    final price = r.price == null ? null : r.free ? s.free : Fmt.money(r.price!, currency);
    return Material(
      color: selected ? ZColors.orangeSoft : ZColors.card,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(18),
        side: BorderSide(color: selected ? ZColors.orange : Colors.transparent, width: 1.4),
      ),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: available ? onTap : null,
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Opacity(
            opacity: available || onTap == null ? 1 : 0.5,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Expanded(
                      child: Text(r.name, style: zText(ZSize.title, weight: ZWeight.bold, height: 1.25)),
                    ),
                    const SizedBox(width: 12),
                    if (price != null)
                      Text(price, style: zText(ZSize.title, weight: ZWeight.bold, color: ZColors.orangeText)),
                  ],
                ),
                const SizedBox(height: 4),
                Text(
                  [_km(r.distanceKm), '${s.start} ${Fmt.dayTime(r.startAt)}', if (r.minAge != null) s.fromAge(r.minAge!)].join(' · '),
                  style: zText(ZSize.small, color: ZColors.muted, height: 1.4),
                ),
                const SizedBox(height: 6),
                Text(
                  r.full ? s.soldOut : !r.open ? s.raceClosed : s.placesLeft(r.placesLeft),
                  style: zText(
                    ZSize.small,
                    weight: ZWeight.semibold,
                    color: available ? ZColors.green : ZColors.red,
                  ),
                ),
                if (available && r.nextPrice != null && r.nextPrice != r.price && r.nextPriceFrom != null) ...[
                  const SizedBox(height: 2),
                  Text(
                    s.thenPrice(Fmt.money(r.nextPrice!, currency), Fmt.day(r.nextPriceFrom!)),
                    style: zText(ZSize.small, color: ZColors.muted),
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// Registration of one runner to a race of a « Course », then its payment (or none when free)
class RaceRegisterScreen extends ConsumerStatefulWidget {
  final PublicEvent event;
  final RaceInfo info;

  const RaceRegisterScreen({super.key, required this.event, required this.info});

  @override
  ConsumerState<RaceRegisterScreen> createState() => _RaceRegisterScreenState();
}

class _RaceRegisterScreenState extends ConsumerState<RaceRegisterScreen> {
  final _form = GlobalKey<FormState>();
  final _runner = RunnerForm();
  late final TextEditingController _payer;
  var _method = 'mobile_money';
  var _busy = false;
  String? _error;

  /// Meta asks for an explicit opt-in: off until switched on
  var _whatsapp = false;

  @override
  void initState() {
    super.initState();
    _payer = TextEditingController(text: _localNumber());
    final open = widget.info.openRaces;
    if (open.length == 1) _runner.raceId = open.first.id;
    // The account fills the runner: most often the buyer runs
    final c = ref.read(sessionProvider.notifier).customer;
    if (c != null) {
      _runner
        ..firstName = c.firstName ?? ''
        ..lastName = c.lastName ?? ''
        ..email = c.email ?? ''
        ..phone = Fmt.phone(c.phone);
    }
  }

  @override
  void dispose() {
    _payer.dispose();
    super.dispose();
  }

  String _localNumber() {
    final d = (ref.read(sessionProvider.notifier).customer?.phone ?? '').replaceAll(RegExp(r'\D'), '');
    return d.length == 12 && d.startsWith('243') ? '${d.substring(3, 6)} ${d.substring(6, 9)} ${d.substring(9)}' : '';
  }

  Race? get _race => widget.info.races.where((r) => r.id == _runner.raceId).firstOrNull;
  double get _price => _race?.price ?? 0;

  Future<void> _submit() async {
    final s = S.of(context);
    setState(() => _error = null);
    if (_race == null) return setState(() => _error = s.chooseRace);
    if (!_form.currentState!.validate()) return setState(() => _error = s.missing(s.runnerSection));
    if (_runner.birthDate == null) return setState(() => _error = s.missing(s.birthDate));
    if (_runner.sex.isEmpty) return setState(() => _error = s.missing(s.sex));
    for (final q in _questions) {
      if (q.required && q.type == 'YESNO' && _runner.answers[q.id] == null) {
        return setState(() => _error = s.missing(q.label));
      }
    }
    if (!_runner.rulesAccepted) return setState(() => _error = s.rulesRequired);

    setState(() => _busy = true);
    final paid = _price > 0;
    final RegistrationStart res;
    try {
      res = await RaceRegistration.register(
        widget.event.id,
        _runner,
        method: paid ? _method : null,
        payerPhone: paid && _method == 'mobile_money' ? ZPhoneField.international(_payer.text) : null,
        whatsapp: _whatsapp,
      );
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.message);
      return;
    } finally {
      if (mounted) setState(() => _busy = false);
    }
    if (!mounted) return;
    if (res.redirectUrl != null) {
      unawaited(launchUrl(Uri.parse(res.redirectUrl!), mode: LaunchMode.inAppBrowserView));
    }
    final race = _race!;
    await Navigator.of(context).push(
      MaterialPageRoute(
        builder: (_) => PaymentResultScreen(
          summary: OrderHeader(event: widget.event, line: '${race.name} · ${_runner.firstName} ${_runner.lastName}'),
          reference: res.confirmed ? null : res.reference,
          card: paid && _method == 'card',
          paidTitle: s.registeredTitle,
          paidText: s.registeredText(res.bibNumber),
          waitingText: s.waitingRegText,
          doneLabel: s.seeBib,
        ),
      ),
    );
  }

  List<RaceQuestion> get _questions =>
      _race == null ? const [] : widget.info.questions.where((q) => q.askedOn(_race!.id)).toList();

  @override
  Widget build(BuildContext context) {
    final s = S.of(context);
    final info = widget.info;
    final r = _runner;
    String? need(String? v, String label) => (v ?? '').trim().isEmpty ? s.missing(label) : null;

    Widget text(String label, String value, ValueChanged<String> onChanged, {
      String? hint,
      TextInputType? keyboard,
      Iterable<String>? autofill,
      bool required = true,
      int maxLength = 100,
      String? Function(String?)? validator,
    }) => Padding(
      padding: const EdgeInsets.only(bottom: 16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          ZLabel(required ? label : '$label (${s.optional.toLowerCase()})'),
          TextFormField(
            key: ValueKey('runner-$label'),
            initialValue: value,
            onChanged: onChanged,
            keyboardType: keyboard,
            autofillHints: autofill,
            textInputAction: TextInputAction.next,
            textCapitalization: keyboard == null ? TextCapitalization.words : TextCapitalization.none,
            inputFormatters: [LengthLimitingTextInputFormatter(maxLength)],
            validator: validator ?? (required ? (v) => need(v, label) : null),
            cursorColor: ZColors.orange,
            style: zText(ZSize.title),
            decoration: InputDecoration(hintText: hint),
          ),
        ],
      ),
    );

    Widget choice(String label, String? value, List<(String, String)> items, ValueChanged<String?> onChanged, {bool required = true}) =>
        Padding(
          padding: const EdgeInsets.only(bottom: 16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              ZLabel(label),
              DropdownButtonFormField<String>(
                initialValue: value == null || value.isEmpty ? null : value,
                isExpanded: true,
                hint: Text(s.choose, style: zText(ZSize.title, color: ZColors.muted)),
                items: [
                  for (final (v, l) in items)
                    DropdownMenuItem(value: v, child: Text(l, style: zText(ZSize.title), overflow: TextOverflow.ellipsis)),
                ],
                onChanged: onChanged,
                validator: required ? (v) => need(v, label) : null,
                dropdownColor: ZColors.card,
                borderRadius: BorderRadius.circular(14),
              ),
            ],
          ),
        );

    Widget toggle(String label, List<(Object, String)> options, Object? value, ValueChanged<Object> onChanged) => Padding(
      padding: const EdgeInsets.only(bottom: 16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          ZLabel(label),
          Row(
            children: [
              for (final (i, (v, l)) in options.indexed) ...[
                if (i > 0) const SizedBox(width: 10),
                Expanded(child: ZChip(label: l, selected: value == v, fill: true, onTap: () => setState(() => onChanged(v)))),
              ],
            ],
          ),
        ],
      ),
    );

    Widget date(String label, DateTime? value, ValueChanged<DateTime> onChanged, {DateTime? last}) => Padding(
      padding: const EdgeInsets.only(bottom: 16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          ZLabel(label),
          ZCard(
            color: ZColors.card,
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 15),
            onTap: () async {
              final now = DateTime.now();
              final d = await showDatePicker(
                context: context,
                initialDate: value ?? DateTime(now.year - 25, 1, 1),
                firstDate: DateTime(1920),
                lastDate: last ?? DateTime(now.year + 5),
                initialDatePickerMode: DatePickerMode.year,
              );
              if (d != null) setState(() => onChanged(d));
            },
            child: Row(
              children: [
                Expanded(
                  child: Text(
                    value == null ? s.choose : Fmt.dayDate(value),
                    style: zText(ZSize.title, color: value == null ? ZColors.muted : ZColors.ink),
                  ),
                ),
                Icon(Icons.calendar_today_rounded, size: 18, color: ZColors.muted),
              ],
            ),
          ),
        ],
      ),
    );

    final known = _countries.any((c) => c.$1 == r.nationality);
    final paid = _price > 0;
    final total = paid ? Fmt.money(_price, info.currency) : s.free;

    return Scaffold(
      appBar: zAppBar(s.registerTitle),
      body: Form(
        key: _form,
        child: ListView(
          padding: const EdgeInsets.fromLTRB(24, 4, 24, 32),
          children: [
            OrderHeader(event: widget.event, line: Fmt.dayLongTime(widget.event.start)),
            const SizedBox(height: 26),
            Text(s.chooseRace, style: zText(ZSize.h1, weight: ZWeight.bold)),
            const SizedBox(height: 12),
            if (info.openRaces.isEmpty) Text(s.noRaceOpen, style: zText(ZSize.body, color: ZColors.muted)),
            for (final race in info.races) ...[
              RaceTile(
                race: race,
                currency: info.currency,
                selected: race.id == r.raceId,
                onTap: () => setState(() {
                  r.raceId = race.id;
                  r.answers.clear();
                }),
              ),
              const SizedBox(height: 10),
            ],
            const SizedBox(height: 18),
            Text(s.runnerSection, style: zText(ZSize.h1, weight: ZWeight.bold)),
            const SizedBox(height: 6),
            Text(s.runnerNote, style: zText(ZSize.small, color: ZColors.muted, height: 1.45)),
            const SizedBox(height: 16),
            text(s.firstName, r.firstName, (v) => r.firstName = v, autofill: const [AutofillHints.givenName], maxLength: 60),
            text(s.lastName, r.lastName, (v) => r.lastName = v, autofill: const [AutofillHints.familyName], maxLength: 60),
            date(s.birthDate, r.birthDate, (d) => r.birthDate = d, last: DateTime.now()),
            toggle(s.sex, [('F', s.female), ('M', s.male)], r.sex.isEmpty ? null : r.sex, (v) => r.sex = v as String),
            choice(
              s.nationality,
              known ? r.nationality : 'XX',
              [..._countries, ('XX', s.otherCountry)],
              (v) => setState(() => r.nationality = v == 'XX' ? '' : v ?? 'CD'),
            ),
            if (!known)
              text(
                s.countryCode,
                r.nationality,
                (v) => r.nationality = v.trim().toUpperCase(),
                maxLength: 2,
                validator: (v) => RegExp(r'^[A-Za-z]{2}$').hasMatch(v?.trim() ?? '') ? null : s.missing(s.nationality),
              ),
            text(
              s.email,
              r.email,
              (v) => r.email = v,
              keyboard: TextInputType.emailAddress,
              autofill: const [AutofillHints.email],
              maxLength: 120,
              required: false,
              hint: s.emailOptional,
              // Optional: most runners have none, the bib also comes by SMS
              validator: (v) => (v?.trim() ?? '').isEmpty || RegExp(r'^[^@\s]+@[^@\s]+\.[^@\s]+$').hasMatch(v!.trim()) ? null : s.invalidEmail,
            ),
            text(s.runnerPhone, r.phone, (v) => r.phone = v, keyboard: TextInputType.phone, hint: '081…, +33…', maxLength: 20),
            text(s.emergencyName, r.emergencyName, (v) => r.emergencyName = v, hint: s.emergencyHint),
            text(s.emergencyPhone, r.emergencyPhone, (v) => r.emergencyPhone = v, keyboard: TextInputType.phone, maxLength: 20),
            if (info.tshirtSizes.isNotEmpty)
              choice(s.tshirt, r.tshirtSize, [for (final t in info.tshirtSizes) (t, t)], (v) => r.tshirtSize = v ?? ''),
            text(s.club, r.club, (v) => r.club = v, required: false, maxLength: 80),
            for (final q in _questions) ..._question(q),
            if (info.certificateRequired) ...[
              Text(s.certificateNeeded, style: zText(ZSize.small, color: ZColors.muted, height: 1.45)),
              const SizedBox(height: 14),
            ],
            InkWell(
              borderRadius: BorderRadius.circular(12),
              onTap: () => setState(() => r.rulesAccepted = !r.rulesAccepted),
              child: Row(
                children: [
                  Checkbox(
                    value: r.rulesAccepted,
                    activeColor: ZColors.orange,
                    onChanged: (v) => setState(() => r.rulesAccepted = v ?? false),
                  ),
                  Expanded(child: Text(s.acceptRules, style: zText(ZSize.body, weight: ZWeight.medium))),
                ],
              ),
            ),
            if ((info.rules ?? '').trim().isNotEmpty)
              Align(
                alignment: Alignment.centerLeft,
                child: TextButton(
                  onPressed: () => _showRules(context, info.rules!.trim()),
                  child: Text(
                    s.readRules,
                    style: zText(ZSize.body, weight: ZWeight.semibold, color: ZColors.orangeText)
                        .copyWith(decoration: TextDecoration.underline),
                  ),
                ),
              ),
            const SizedBox(height: 8),
            WhatsappOptIn(value: _whatsapp, onChanged: (v) => setState(() => _whatsapp = v), label: s.whatsappBib),
            if (paid) ...[
              const SizedBox(height: 20),
              Text(s.howToPay, style: zText(ZSize.h1, weight: ZWeight.bold)),
              const SizedBox(height: 14),
              Row(
                children: [
                  Expanded(child: ZChip(label: s.mobileMoney, selected: _method == 'mobile_money', fill: true, onTap: () => setState(() => _method = 'mobile_money'))),
                  const SizedBox(width: 12),
                  Expanded(child: ZChip(label: s.card, selected: _method == 'card', fill: true, onTap: () => setState(() => _method = 'card'))),
                ],
              ),
              const SizedBox(height: 18),
              if (_method == 'mobile_money') ...[
                ZLabel(s.mobileMoneyNumber),
                ZPhoneField(controller: _payer),
                const SizedBox(height: 8),
                Text(s.confirmOnPhone, style: zText(ZSize.small, color: ZColors.muted)),
              ] else
                Text(s.cardNote, style: zText(ZSize.body, color: ZColors.muted, height: 1.5)),
            ],
          ],
        ),
      ),
      // The error stays in sight above the button, wherever the form is scrolled
      bottomNavigationBar: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (_error != null)
            Container(
              color: ZColors.red.withValues(alpha: 0.1),
              padding: const EdgeInsets.fromLTRB(24, 12, 24, 12),
              child: Text(_error!, style: zText(ZSize.body, weight: ZWeight.semibold, color: ZColors.red, height: 1.4)),
            ),
          ZActionBar(
            caption: s.totalToPay,
            amount: _race == null ? '—' : total,
            label: paid ? s.pay(total) : s.registerFree,
            loading: _busy,
            onPressed: info.openRaces.isEmpty ? null : _submit,
          ),
        ],
      ),
    );
  }

  List<Widget> _question(RaceQuestion q) {
    final s = S.of(context);
    final a = _runner.answers;
    final label = q.required && q.type != 'FILE' ? q.label : '${q.label} (${s.optional.toLowerCase()})';
    final help = q.help == null ? null : Text(q.help!, style: zText(ZSize.small, color: ZColors.muted));
    Widget box(List<Widget> children) => Padding(
      padding: const EdgeInsets.only(bottom: 16),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: children),
    );
    switch (q.type) {
      case 'CHOICE':
        return [
          box([
            ZLabel(label),
            if (help != null) ...[help, const SizedBox(height: 6)],
            DropdownButtonFormField<String>(
              initialValue: a[q.id] as String?,
              isExpanded: true,
              hint: Text(s.choose, style: zText(ZSize.title, color: ZColors.muted)),
              items: [
                for (final o in q.options)
                  DropdownMenuItem(value: o.id, child: Text(o.label, style: zText(ZSize.title), overflow: TextOverflow.ellipsis)),
              ],
              onChanged: (v) => a[q.id] = v ?? '',
              validator: q.required ? (v) => v == null ? s.missing(q.label) : null : null,
              dropdownColor: ZColors.card,
            ),
          ]),
        ];
      case 'YESNO':
        return [
          box([
            ZLabel(label),
            if (help != null) ...[help, const SizedBox(height: 6)],
            Row(
              children: [
                Expanded(child: ZChip(label: s.yes, selected: a[q.id] == true, fill: true, onTap: () => setState(() => a[q.id] = true))),
                const SizedBox(width: 10),
                Expanded(child: ZChip(label: s.no, selected: a[q.id] == false, fill: true, onTap: () => setState(() => a[q.id] = false))),
              ],
            ),
          ]),
        ];
      case 'DATE':
        final v = DateTime.tryParse(a[q.id] as String? ?? '');
        return [
          box([
            ZLabel(label),
            if (help != null) ...[help, const SizedBox(height: 6)],
            ZCard(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 15),
              onTap: () async {
                final d = await showDatePicker(
                  context: context,
                  initialDate: v ?? DateTime.now(),
                  firstDate: DateTime(1920),
                  lastDate: DateTime(DateTime.now().year + 5),
                );
                if (d != null) {
                  setState(() => a[q.id] = '${d.year}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}');
                }
              },
              child: Text(
                v == null ? s.choose : Fmt.dayDate(v),
                style: zText(ZSize.title, color: v == null ? ZColors.muted : ZColors.ink),
              ),
            ),
          ]),
        ];
      case 'FILE':
        return [
          box([ZLabel(label), Text(s.fileLater, style: zText(ZSize.small, color: ZColors.muted, height: 1.45))]),
        ];
      default:
        return [
          box([
            ZLabel(label),
            if (help != null) ...[help, const SizedBox(height: 6)],
            TextFormField(
              initialValue: a[q.id] as String?,
              onChanged: (v) => a[q.id] = v,
              inputFormatters: [LengthLimitingTextInputFormatter(500)],
              validator: q.required ? (v) => (v ?? '').trim().isEmpty ? s.missing(q.label) : null : null,
              cursorColor: ZColors.orange,
              style: zText(ZSize.title),
            ),
          ]),
        ];
    }
  }

  void _showRules(BuildContext context, String rules) {
    final s = S.of(context);
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: ZColors.page,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(24))),
      builder: (_) => DraggableScrollableSheet(
        expand: false,
        initialChildSize: 0.75,
        maxChildSize: 0.92,
        builder: (_, controller) => ListView(
          controller: controller,
          padding: const EdgeInsets.fromLTRB(24, 24, 24, 40),
          children: [
            Text(s.rulesTitle, style: zText(ZSize.h1, weight: ZWeight.bold)),
            const SizedBox(height: 14),
            Text(rules, style: zText(ZSize.body, height: 1.6)),
          ],
        ),
      ),
    );
  }
}
