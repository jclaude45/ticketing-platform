import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:zaya_app/core/rotating_qr.dart';

// Reference values made by the backend (src/qrcode/ticket-rotation.ts, secret "test-secret"):
// the app must make the very same codes or the door refuses them
void main() {
  const key = 'Qe/OSzLL86Poj6S2onTA853/7mOJMRVMULSepwuvhC4='; // gitleaks:allow (made from the test secret "test-secret")

  test('same codes as the server', () {
    expect(RotatingQr.code(base64Decode(key), 59000000), 'MVVMUNWH');
    expect(RotatingQr.code(base64Decode(key), 59000001), 'DRJNOQZI');
  });

  test('adds the code to the QR and counts down to the next one', () {
    final at = DateTime.fromMillisecondsSinceEpoch(59000000 * 30 * 1000 + 12000);
    final qr = jsonDecode(RotatingQr.content('{"id":"t1","sn":"SN-1","v":"2"}', key, 30, at)) as Map;
    expect(qr, {'id': 't1', 'sn': 'SN-1', 'v': '2', 'r': 'MVVMUNWH'});
    expect(RotatingQr.secondsLeft(30, at), 18);
  });
}
