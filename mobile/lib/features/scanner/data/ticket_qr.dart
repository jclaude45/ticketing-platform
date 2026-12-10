import 'dart:convert';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';

/// Ticket reference read from a ZAYA QR code: v2 `{"id","sn","v":"2"}` or legacy v1
/// `{"p": "{\"tid\",\"sn\",...}", "s": signature}`. Null when it is not a ZAYA ticket.
({String id, String serial})? parseTicketQr(String content) {
  try {
    final raw = jsonDecode(content);
    if (raw is! Map) return null;
    String? id;
    String? serial;
    if (raw['v'] == '2') {
      id = raw['id'] as String?;
      serial = raw['sn'] as String?;
    } else if (raw['p'] is String) {
      final payload = jsonDecode(raw['p'] as String) as Map;
      id = payload['tid'] as String?;
      serial = payload['sn'] as String?;
    }
    if (id == null || id.isEmpty || serial == null || serial.isEmpty) return null;
    return (id: id, serial: serial);
  } catch (_) {
    return null;
  }
}

/// Code of the moment ("r") of a rotating QR shown by the ZAYA app (« app only » events)
String? ticketQrRotation(String content) {
  try {
    final raw = jsonDecode(content);
    return raw is Map && raw['r'] is String ? raw['r'] as String : null;
  } catch (_) {
    return null;
  }
}

/// Checks a rotating code offline, as the server does: ticket key = HMAC(event key,
/// "tkt:id:serial"), code = 8 base32 characters of HMAC(ticket key, 30-second step). Accepts
/// a minute behind and 30 seconds ahead of this phone's clock.
bool rotationCodeValid({
  required List<int> eventKey,
  required int stepSeconds,
  required String ticketId,
  required String serial,
  required String? code,
  DateTime? at,
}) {
  if (code == null || !RegExp(r'^[A-Z2-7]{8}$').hasMatch(code)) return false;
  final ticketKey = Hmac(sha256, eventKey).convert(utf8.encode('tkt:$ticketId:$serial')).bytes;
  final now = (at ?? DateTime.now()).millisecondsSinceEpoch ~/ 1000 ~/ stepSeconds;
  for (var step = now - 2; step <= now + 1; step++) {
    if (rotationCode(ticketKey, step) == code) return true;
  }
  return false;
}

String rotationCode(List<int> ticketKey, int step) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  final counter = ByteData(8)..setInt64(0, step);
  final mac = Hmac(sha256, ticketKey).convert(counter.buffer.asUint8List()).bytes.sublist(0, 5);
  var bits = 0, value = 0;
  final out = StringBuffer();
  for (final byte in mac) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out.write(alphabet[(value >> (bits - 5)) & 31]);
      bits -= 5;
    }
    value &= (1 << bits) - 1;
  }
  return out.toString();
}
