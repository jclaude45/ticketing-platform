import 'dart:convert';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';

/// Code of the moment of a rotating QR (« app only » events), as the server makes it:
/// 8 base32 characters of HMAC-SHA256(ticket key, 30-second step as 8 bytes big-endian).
/// Worked out on the phone, so the QR keeps turning offline.
class RotatingQr {
  RotatingQr._();

  static const _base32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

  /// Gap between the phone's clock and the server's, learnt from the API's answers: a phone
  /// set a few minutes off still shows the right code
  static Duration clockOffset = Duration.zero;

  static DateTime now() => DateTime.now().add(clockOffset);

  static int step(DateTime at, int stepSeconds) => at.millisecondsSinceEpoch ~/ 1000 ~/ stepSeconds;

  static String code(List<int> key, int step) {
    final counter = ByteData(8)..setInt64(0, step);
    final mac = Hmac(sha256, key).convert(counter.buffer.asUint8List()).bytes.sublist(0, 5);
    var bits = 0, value = 0;
    final out = StringBuffer();
    for (final byte in mac) {
      value = (value << 8) | byte;
      bits += 8;
      while (bits >= 5) {
        out.write(_base32[(value >> (bits - 5)) & 31]);
        bits -= 5;
      }
      value &= (1 << bits) - 1;
    }
    return out.toString();
  }

  /// The ticket's QR with the code of the moment added ("r")
  static String content(String qr, String keyBase64, int stepSeconds, [DateTime? at]) {
    final data = jsonDecode(qr) as Map<String, dynamic>;
    data['r'] = code(base64Decode(keyBase64), step(at ?? now(), stepSeconds));
    return jsonEncode(data);
  }

  /// Seconds left before the next code
  static int secondsLeft(int stepSeconds, [DateTime? at]) {
    final s = (at ?? now()).millisecondsSinceEpoch ~/ 1000;
    return stepSeconds - s % stepSeconds;
  }
}
