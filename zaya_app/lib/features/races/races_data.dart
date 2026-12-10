import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/api/api_client.dart';
import '../../core/api/api_exception.dart';

/// A race of a « Course » event (GET /public/events/:id/races), at today's price
class Race {
  final String id;
  final String name;
  final double distanceKm;
  final DateTime startAt;
  final int? minAge;
  final int placesLeft;
  final bool full;
  final bool open;

  /// Today's price; null when no price tier is running (registrations not open)
  final double? price;
  final String? nextPriceLabel;
  final double? nextPrice;
  final DateTime? nextPriceFrom;

  const Race({
    required this.id,
    required this.name,
    required this.distanceKm,
    required this.startAt,
    this.minAge,
    required this.placesLeft,
    required this.full,
    required this.open,
    this.price,
    this.nextPriceLabel,
    this.nextPrice,
    this.nextPriceFrom,
  });

  bool get free => price == 0;

  factory Race.fromJson(Map<String, dynamic> j) {
    final p = j['price'] as Map<String, dynamic>?;
    final n = j['nextPrice'] as Map<String, dynamic>?;
    return Race(
      id: j['id'] as String,
      name: j['name'] as String? ?? '',
      distanceKm: (j['distanceKm'] as num?)?.toDouble() ?? 0,
      startAt: DateTime.parse(j['startAt'] as String),
      minAge: (j['minAge'] as num?)?.toInt(),
      placesLeft: (j['placesLeft'] as num?)?.toInt() ?? 0,
      full: j['full'] == true,
      open: j['open'] == true,
      price: (p?['amount'] as num?)?.toDouble(),
      nextPriceLabel: n?['label'] as String?,
      nextPrice: (n?['amount'] as num?)?.toDouble(),
      nextPriceFrom: DateTime.tryParse(n?['from'] as String? ?? ''),
    );
  }
}

/// A question of the organizer, asked on some races or all
class RaceQuestion {
  final String id;
  final String type; // CHOICE, TEXT, YESNO, DATE, FILE
  final String label;
  final String? help;
  final bool required;
  final List<({String id, String label})> options;
  final List<String> raceIds;

  const RaceQuestion({
    required this.id,
    required this.type,
    required this.label,
    this.help,
    required this.required,
    this.options = const [],
    this.raceIds = const [],
  });

  bool askedOn(String raceId) => raceIds.isEmpty || raceIds.contains(raceId);

  factory RaceQuestion.fromJson(Map<String, dynamic> j) => RaceQuestion(
    id: j['id'] as String,
    type: j['type'] as String? ?? 'TEXT',
    label: j['label'] as String? ?? '',
    help: j['help'] as String?,
    required: j['required'] == true,
    options: ((j['options'] as List?) ?? const [])
        .map((o) => (id: o['id'] as String, label: o['label'] as String? ?? ''))
        .toList(),
    raceIds: ((j['templateIds'] as List?) ?? const []).cast<String>(),
  );
}

/// Everything the registration needs: the races, the rules and the conditions
class RaceInfo {
  final String currency;
  final List<Race> races;
  final String? rules;
  final List<String> tshirtSizes;
  final List<RaceQuestion> questions;
  final bool certificateRequired;
  final bool transferAllowed;
  final bool deferralAllowed;
  final String? refundPolicy;
  final String? pickupPlace;
  final String? pickupHours;

  const RaceInfo({
    required this.currency,
    required this.races,
    this.rules,
    this.tshirtSizes = const [],
    this.questions = const [],
    this.certificateRequired = false,
    this.transferAllowed = false,
    this.deferralAllowed = false,
    this.refundPolicy,
    this.pickupPlace,
    this.pickupHours,
  });

  List<Race> get openRaces => races.where((r) => r.open && !r.full).toList();

  /// Lowest price of the open races (« Dès … »); null when none is open
  double? get minPrice {
    final prices = openRaces.map((r) => r.price).whereType<double>().toList();
    return prices.isEmpty ? null : prices.reduce((a, b) => a < b ? a : b);
  }

  factory RaceInfo.fromJson(Map<String, dynamic> j) {
    final c = j['conditions'] as Map<String, dynamic>? ?? const {};
    final pickup = j['pickup'] as Map<String, dynamic>?;
    return RaceInfo(
      currency: j['currency'] as String? ?? 'USD',
      races: ((j['races'] as List?) ?? const [])
          .map((r) => Race.fromJson(r as Map<String, dynamic>))
          .toList(),
      rules: j['rules'] as String?,
      tshirtSizes: ((j['tshirtSizes'] as List?) ?? const []).cast<String>(),
      questions: ((j['customFields'] as List?) ?? const [])
          .map((q) => RaceQuestion.fromJson(q as Map<String, dynamic>))
          .toList(),
      certificateRequired: (c['certificate'] as Map?)?['required'] == true,
      transferAllowed: (c['transfer'] as Map?)?['allowed'] == true,
      deferralAllowed: (c['deferral'] as Map?)?['allowed'] == true,
      refundPolicy: (c['refund'] as Map?)?['policy'] as String?,
      pickupPlace: pickup?['place'] as String?,
      pickupHours: pickup?['hours'] as String?,
    );
  }
}

final raceInfoProvider = FutureProvider.autoDispose.family<RaceInfo, String>(
  (ref, eventId) async => RaceInfo.fromJson(
    await ApiClient.instance.get('/public/events/$eventId/races') as Map<String, dynamic>,
  ),
);

/// The runner typed in the form (the body of POST /customer/events/:id/registrations)
class RunnerForm {
  String raceId = '';
  String firstName = '';
  String lastName = '';
  DateTime? birthDate;
  String sex = '';
  String nationality = 'CD';
  String email = '';
  String phone = '';
  String emergencyName = '';
  String emergencyPhone = '';
  String tshirtSize = '';
  String club = '';
  final answers = <String, Object>{};
  bool rulesAccepted = false;

  Map<String, dynamic> toJson() {
    final d = birthDate!;
    String two(int n) => n.toString().padLeft(2, '0');
    return {
      'raceId': raceId,
      'firstName': firstName.trim(),
      'lastName': lastName.trim(),
      'birthDate': '${d.year}-${two(d.month)}-${two(d.day)}',
      'sex': sex,
      'nationality': nationality,
      'email': email.trim(),
      'phone': phone.trim(),
      'emergencyName': emergencyName.trim(),
      'emergencyPhone': emergencyPhone.trim(),
      if (tshirtSize.isNotEmpty) 'tshirtSize': tshirtSize,
      if (club.trim().isNotEmpty) 'club': club.trim(),
      'answers': {
        for (final e in answers.entries)
          if (e.value != '') e.key: e.value,
      },
      'rulesAccepted': rulesAccepted,
    };
  }
}

/// Answer of the registration: confirmed at once (free race), or a payment to follow
class RegistrationStart {
  final bool confirmed;
  final String? reference;
  final String? redirectUrl;
  final int? bibNumber;

  const RegistrationStart({required this.confirmed, this.reference, this.redirectUrl, this.bibNumber});
}

class RaceRegistration {
  RaceRegistration._();

  static Future<RegistrationStart> register(
    String eventId,
    RunnerForm runner, {
    String? method,
    String? payerPhone,
    bool whatsapp = false,
  }) async {
    try {
      final r = await ApiClient.instance.post('/customer/events/$eventId/registrations', {
        'runners': [runner.toJson()],
        'paymentMethod': ?method,
        'whatsapp': whatsapp,
        if (payerPhone != null && payerPhone.trim().isNotEmpty) 'payerPhone': payerPhone.trim(),
      }) as Map<String, dynamic>;
      final runners = (r['runners'] as List?) ?? const [];
      return RegistrationStart(
        confirmed: r['status'] == 'CONFIRMED' || r['status'] == 'DONE',
        reference: r['reference'] as String?,
        redirectUrl: r['redirectUrl'] as String?,
        bibNumber: runners.isEmpty
            ? (r['bibNumber'] as num?)?.toInt()
            : ((runners.first as Map)['bibNumber'] as num?)?.toInt(),
      );
    } catch (e) {
      throw ApiException.from(e);
    }
  }
}

/// A registration of the customer (GET /customer/registrations), kept with the wallet
class MyRegistration {
  final String id;
  final String status; // PENDING_PAYMENT, CONFIRMED, TRANSFERRED, DEFERRED
  final String firstName;
  final String lastName;
  final int? bibNumber;
  final String? tshirtSize;
  final DateTime? checkedInAt;
  final String raceName;
  final double distanceKm;
  final DateTime startAt;
  final String eventId;
  final String eventName;
  final String venue;
  final String city;
  final String? bannerUrl;

  /// The bib pickup QR; null once picked up or when it can no longer be
  final String? qr;

  /// Certificate: TO_PROVIDE, PENDING, APPROVED, REJECTED; null when none is asked
  final String? certificate;
  final String? certificateNote;
  final int filesMissing;
  final String? transferTo;
  final String? resultTime;
  final String? resultStatus;
  final int? overallRank;

  const MyRegistration({
    required this.id,
    required this.status,
    required this.firstName,
    required this.lastName,
    this.bibNumber,
    this.tshirtSize,
    this.checkedInAt,
    required this.raceName,
    required this.distanceKm,
    required this.startAt,
    required this.eventId,
    required this.eventName,
    required this.venue,
    required this.city,
    this.bannerUrl,
    this.qr,
    this.certificate,
    this.certificateNote,
    this.filesMissing = 0,
    this.transferTo,
    this.resultTime,
    this.resultStatus,
    this.overallRank,
  });

  String get runnerName => '$firstName $lastName'.trim();

  /// Still to run: until 12 hours after the start
  bool get upcoming =>
      startAt.add(const Duration(hours: 12)).isAfter(DateTime.now()) &&
      (status == 'CONFIRMED' || status == 'PENDING_PAYMENT');

  /// Something to do on zaya.live before the race
  bool get actionNeeded =>
      upcoming && (certificate == 'TO_PROVIDE' || certificate == 'REJECTED' || filesMissing > 0);

  factory MyRegistration.fromJson(Map<String, dynamic> j) {
    final race = j['race'] as Map<String, dynamic>;
    final e = j['event'] as Map<String, dynamic>;
    final cert = j['certificate'] as Map<String, dynamic>?;
    final files = (j['files'] as List?) ?? const [];
    final pending = (j['transfer'] as Map?)?['pending'] as Map?;
    final result = j['result'] as Map<String, dynamic>?;
    return MyRegistration(
      id: j['id'] as String,
      status: j['status'] as String? ?? 'CONFIRMED',
      firstName: j['firstName'] as String? ?? '',
      lastName: j['lastName'] as String? ?? '',
      bibNumber: (j['bibNumber'] as num?)?.toInt(),
      tshirtSize: j['tshirtSize'] as String?,
      checkedInAt: DateTime.tryParse(j['checkedInAt'] as String? ?? ''),
      raceName: race['name'] as String? ?? '',
      distanceKm: (race['distanceKm'] as num?)?.toDouble() ?? 0,
      startAt: DateTime.parse(race['startAt'] as String),
      eventId: e['id'] as String,
      eventName: e['name'] as String? ?? '',
      venue: e['venue'] as String? ?? '',
      city: e['city'] as String? ?? '',
      bannerUrl: e['bannerUrl'] as String?,
      qr: j['qr'] as String?,
      certificate: cert?['status'] as String?,
      certificateNote: cert?['note'] as String?,
      filesMissing: files.where((f) => f['required'] == true && f['sent'] != true).length,
      transferTo: pending?['to'] as String?,
      resultStatus: result?['status'] as String?,
      resultTime: (result?['netTime'] ?? result?['officialTime']) as String?,
      overallRank: (result?['overallRank'] as num?)?.toInt(),
    );
  }
}
