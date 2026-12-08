import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:ticketing_scanner/features/bibs/data/bib_pickup.dart';

/// The bib pickup desk without network: the phone's list applies the server's rules
void main() {
  Map<String, dynamic> row({String certificate = 'APPROVED', String? checkedInAt}) => {
        'id': 'p1',
        'bib_number': 1042,
        'name': 'Aline Testeur',
        'race': '10 km',
        'tshirt_size': 'M',
        'certificate_status': certificate,
        'checked_in_at': checkedInAt,
      };

  test('reads the runner of a ZAYA pickup QR, nothing else', () {
    expect(bibQrParticipantId(jsonEncode({'r': 'p1', 'v': 'bib', 't': 'ABC'})), 'p1');
    expect(bibQrParticipantId(jsonEncode({'id': 't1', 'sn': 'X', 'v': '2'})), isNull); // a ticket
    expect(bibQrParticipantId('pas du json'), isNull);
  });

  test('hands over a runner whose certificate is validated', () {
    final card = BibPickup.fromLocal(row(), certificateRequired: true);
    expect(card.canHandOver, isTrue);
    expect(card.offline, isTrue);
    expect(card.certificateLabel, 'Validé');
  });

  test('blocks the bib while the required certificate is not validated', () {
    expect(BibPickup.fromLocal(row(certificate: 'PENDING'), certificateRequired: true).refusal, contains('pas encore vérifié'));
    expect(BibPickup.fromLocal(row(certificate: 'REJECTED'), certificateRequired: true).refusal, 'Certificat médical refusé');
    expect(BibPickup.fromLocal(row(certificate: 'TO_PROVIDE'), certificateRequired: false).canHandOver, isTrue);
  });

  test('flags a bib already taken, with its time', () {
    final card = BibPickup.fromLocal(row(checkedInAt: '2027-06-12T09:30:00.000Z'), certificateRequired: true);
    expect(card.canHandOver, isFalse);
    expect(card.refusal, 'Dossard déjà retiré');
    expect(card.checkedInAt?.toUtc(), DateTime.utc(2027, 6, 12, 9, 30));
  });
}
