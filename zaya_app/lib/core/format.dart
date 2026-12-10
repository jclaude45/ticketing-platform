import 'package:intl/intl.dart';

/// French formats of the app (dates in Kinshasa time as on the web dashboard)
class Fmt {
  Fmt._();

  static final _int = NumberFormat.decimalPattern('fr');
  static final _money = NumberFormat.decimalPatternDigits(
    locale: 'fr',
    decimalDigits: 0,
  );
  static final _money2 = NumberFormat.decimalPatternDigits(
    locale: 'fr',
    decimalDigits: 2,
  );

  static String count(num n) => _int.format(n);

  static String money(num amount, String currency) {
    final whole = amount == amount.roundToDouble();
    final symbol = switch (currency) {
      'USD' => '\$',
      'EUR' => '€',
      _ => currency,
    };
    final value = (whole ? _money : _money2).format(amount);
    return '$value $symbol';
  }

  /// DRC numbers are stored as 243 + 9 digits: shown « +243 812 345 678 »
  static String phone(String raw) {
    final d = raw.replaceAll(RegExp(r'\D'), '');
    if (d.length == 12 && d.startsWith('243')) {
      return '+243 ${d.substring(3, 6)} ${d.substring(6, 9)} ${d.substring(9)}';
    }
    return raw;
  }

  /// Same day in Kinshasa (an evening that ends after midnight counts as the same outing)
  static bool sameDay(DateTime a, DateTime b) {
    final ka = kinshasa(a), kb = kinshasa(b);
    final next = DateTime.utc(ka.year, ka.month, ka.day + 1, 6);
    return kb.isBefore(next);
  }

  static String percent(double ratio) => '${(ratio * 100).round()} %';

  /// Kinshasa is UTC+1 all year
  static DateTime kinshasa(DateTime d) =>
      d.toUtc().add(const Duration(hours: 1));

  static String day(DateTime d) =>
      DateFormat('EEE d MMM yyyy', 'fr').format(kinshasa(d));

  /// A calendar date as picked (birth date): « 12 mars 1990 », no time zone shift
  static String dayDate(DateTime d) => DateFormat('d MMMM yyyy', 'fr').format(d);

  static String dayTime(DateTime d) =>
      DateFormat("EEE d MMM 'à' HH:mm", 'fr').format(kinshasa(d));

  /// « Jeudi 26 déc. »
  static String dayLong(DateTime d) =>
      _cap(DateFormat('EEEE d MMM', 'fr').format(kinshasa(d)));

  /// « Jeudi 26 déc., 22:00 »
  static String dayLongTime(DateTime d) => '${dayLong(d)}, ${time(d)}';

  /// « Jeudi 26 déc. 2024 »
  static String dayLongYear(DateTime d) =>
      _cap(DateFormat('EEEE d MMM yyyy', 'fr').format(kinshasa(d)));

  static String _cap(String s) =>
      s.isEmpty ? s : s[0].toUpperCase() + s.substring(1);

  static String time(DateTime d) =>
      DateFormat('HH:mm', 'fr').format(kinshasa(d));

  /// "il y a 5 min", "hier", "12 oct."
  static String ago(DateTime d) {
    final diff = DateTime.now().difference(d);
    if (diff.inMinutes < 1) return 'à l’instant';
    if (diff.inMinutes < 60) return 'il y a ${diff.inMinutes} min';
    if (diff.inHours < 24) return 'il y a ${diff.inHours} h';
    if (diff.inDays == 1) return 'hier';
    if (diff.inDays < 7) return 'il y a ${diff.inDays} j';
    return DateFormat('d MMM', 'fr').format(kinshasa(d));
  }
}
