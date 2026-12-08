import 'dart:convert';

import 'package:sqflite/sqflite.dart';
import 'package:uuid/uuid.dart';

import '../../../core/constants/api_endpoints.dart';
import '../../../core/constants/app_constants.dart';
import '../../../core/error/exceptions.dart';
import '../../../core/network/dio_client.dart';
import '../../../core/network/network_info.dart';
import '../../../core/storage/local_database.dart';

/// A runner at the bib pickup desk: what to hand over, and whether it may be handed over.
class BibPickup {
  final String id;
  final int? bibNumber;
  final String name;
  final String race;
  final String? tshirtSize;
  final bool certificateRequired;
  final String certificateStatus;
  final DateTime? checkedInAt;
  final bool canHandOver;

  /// Why the bib can't be handed over (certificate, already handed, transferred...)
  final String? refusal;

  /// Just handed over by this desk
  final bool handedNow;

  /// Read from the phone's list (no network): handed over, it waits to be sent
  final bool offline;

  const BibPickup({
    required this.id,
    this.bibNumber,
    required this.name,
    required this.race,
    this.tshirtSize,
    required this.certificateRequired,
    required this.certificateStatus,
    this.checkedInAt,
    required this.canHandOver,
    this.refusal,
    this.handedNow = false,
    this.offline = false,
  });

  String get certificateLabel => switch (certificateStatus) {
        'APPROVED' => 'Validé',
        'PENDING' => 'À vérifier',
        'REJECTED' => 'Refusé',
        _ => 'Manquant',
      };

  factory BibPickup.fromJson(Map<String, dynamic> j) => BibPickup(
        id: j['id'] as String,
        bibNumber: (j['bibNumber'] as num?)?.toInt(),
        name: j['name'] as String? ?? '',
        race: j['race'] as String? ?? '',
        tshirtSize: j['tshirtSize'] as String?,
        certificateRequired: j['certificateRequired'] == true,
        certificateStatus: j['certificateStatus'] as String? ?? 'TO_PROVIDE',
        checkedInAt: DateTime.tryParse('${j['checkedInAt']}')?.toLocal(),
        canHandOver: j['canHandOver'] == true,
        refusal: j['refusal'] as String?,
        handedNow: j['handedNow'] == true,
      );

  /// The same rules as the server, from the phone's list
  factory BibPickup.fromLocal(Map<String, dynamic> row, {required bool certificateRequired, bool handedNow = false}) {
    final checkedInAt = DateTime.tryParse('${row['checked_in_at']}')?.toLocal();
    final certificate = row['certificate_status'] as String? ?? 'TO_PROVIDE';
    final String? refusal = checkedInAt != null
        ? 'Dossard déjà retiré'
        : certificateRequired && certificate != 'APPROVED'
            ? (certificate == 'PENDING'
                ? 'Certificat médical pas encore vérifié par l\'organisateur'
                : certificate == 'REJECTED' ? 'Certificat médical refusé' : 'Certificat médical manquant')
            : null;
    return BibPickup(
      id: row['id'] as String,
      bibNumber: row['bib_number'] as int?,
      name: row['name'] as String? ?? '',
      race: row['race'] as String? ?? '',
      tshirtSize: row['tshirt_size'] as String?,
      certificateRequired: certificateRequired,
      certificateStatus: certificate,
      checkedInAt: checkedInAt,
      canHandOver: refusal == null,
      refusal: refusal,
      handedNow: handedNow,
      offline: true,
    );
  }
}

/// What a sync of the hand-overs made without network did
class BibSyncReport {
  final int sent;
  final int conflicts;
  final int refused;

  const BibSyncReport({this.sent = 0, this.conflicts = 0, this.refused = 0});
}

/// The runner id of a pickup QR (ZAYA format `{"r": id, "v": "bib", "t": tag}`), or null.
/// Offline the tag can't be checked: the id must be in the race's list, like tickets.
String? bibQrParticipantId(String content) {
  try {
    final data = jsonDecode(content);
    if (data is Map && data['v'] == 'bib' && data['r'] is String) return data['r'] as String;
  } catch (_) {}
  return null;
}

/// Bib pickup desk of a race: online first; without network, the runners' list downloaded
/// on the phone decides and the hand-overs wait in a queue, sent by the sync.
class BibRepository {
  final DioClient dioClient;
  final LocalDatabase db;
  final NetworkInfo networkInfo;
  final _uuid = const Uuid();

  BibRepository({required this.dioClient, required this.db, required this.networkInfo});

  /// The race's confirmed runners on the phone; hand-overs not sent yet stay handed over
  Future<void> downloadPack(String eventId) async {
    final Map<String, dynamic> pack;
    try {
      final res = await dioClient.get(ApiEndpoints.bibsPack(eventId));
      final body = res.data as Map<String, dynamic>? ?? {};
      pack = body['data'] as Map<String, dynamic>? ?? body;
    } catch (e) {
      throw toAppException(e);
    }
    final database = await db.database;
    await database.transaction((txn) async {
      final pending = (await txn.query(AppConstants.pendingHandoversTable, where: 'event_id = ?', whereArgs: [eventId]))
          .map((r) => r['participant_id'] as String)
          .toSet();
      await txn.delete(AppConstants.raceBibsTable, where: 'event_id = ?', whereArgs: [eventId]);
      final batch = txn.batch();
      for (final r in (pack['runners'] as List<dynamic>? ?? const []).cast<Map<String, dynamic>>()) {
        final id = r['id'] as String;
        batch.insert(
          AppConstants.raceBibsTable,
          {
            'id': id,
            'event_id': eventId,
            'bib_number': (r['bibNumber'] as num?)?.toInt(),
            'name': r['name'],
            'race': r['race'],
            'tshirt_size': r['tshirtSize'],
            'certificate_status': r['certificateStatus'] ?? 'TO_PROVIDE',
            'checked_in_at': r['checkedInAt'] ?? (pending.contains(id) ? DateTime.now().toUtc().toIso8601String() : null),
          },
          conflictAlgorithm: ConflictAlgorithm.replace,
        );
      }
      await batch.commit(noResult: true);
      await txn.insert(
        AppConstants.bibPacksTable,
        {'event_id': eventId, 'certificate_required': pack['certificateRequired'] == true ? 1 : 0, 'downloaded_at': DateTime.now().toUtc().toIso8601String()},
        conflictAlgorithm: ConflictAlgorithm.replace,
      );
    });
  }

  Future<bool> hasPack(String eventId) async {
    final rows = await (await db.database).query(AppConstants.bibPacksTable, where: 'event_id = ?', whereArgs: [eventId], limit: 1);
    return rows.isNotEmpty;
  }

  Future<int> runnersOnPhone(String eventId) async {
    final rows = await (await db.database).rawQuery('SELECT COUNT(*) AS n FROM ${AppConstants.raceBibsTable} WHERE event_id = ?', [eventId]);
    return (rows.first['n'] as int?) ?? 0;
  }

  Future<BibPickup> lookup(String eventId, String qrContent) async {
    final offline = await hasPack(eventId) && !await networkInfo.isConnected;
    if (!offline) {
      try {
        final card = await _post(ApiEndpoints.bibLookup(eventId), {'qrContent': qrContent});
        await _remember(eventId, card);
        return card;
      } on NetworkException {
        if (!await hasPack(eventId)) rethrow;
      }
    }
    return _localCard(eventId, qrContent);
  }

  Future<BibPickup> handOver(String eventId, BibPickup card) async {
    if (!card.offline && await networkInfo.isConnected) {
      try {
        final result = await _post(ApiEndpoints.bibHandOver(eventId, card.id), null);
        await _remember(eventId, result);
        return result;
      } on NetworkException {
        if (!await hasPack(eventId)) rethrow;
      }
    }
    // Without network: handed over on the phone, sent by the next sync
    final database = await db.database;
    final now = DateTime.now().toUtc().toIso8601String();
    final updated = await database.update(
      AppConstants.raceBibsTable,
      {'checked_in_at': now},
      where: 'id = ? AND event_id = ? AND checked_in_at IS NULL',
      whereArgs: [card.id, eventId],
    );
    if (updated == 0) return _localCard(eventId, null, id: card.id);
    await database.insert(AppConstants.pendingHandoversTable, {
      'id': _uuid.v4(),
      'event_id': eventId,
      'participant_id': card.id,
      'handed_at': now,
    });
    return _localCard(eventId, null, id: card.id, handedNow: true);
  }

  Future<int> pendingCount() async {
    final rows = await (await db.database).rawQuery('SELECT COUNT(*) AS n FROM ${AppConstants.pendingHandoversTable}');
    return (rows.first['n'] as int?) ?? 0;
  }

  /// Sends the hand-overs made without network, event by event
  Future<BibSyncReport> syncPending() async {
    final database = await db.database;
    final rows = await database.query(AppConstants.pendingHandoversTable, orderBy: 'handed_at ASC');
    if (rows.isEmpty) return const BibSyncReport();
    final byEvent = <String, List<Map<String, dynamic>>>{};
    for (final r in rows) {
      byEvent.putIfAbsent(r['event_id'] as String, () => []).add(r);
    }
    var sent = 0, conflicts = 0, refused = 0;
    for (final entry in byEvent.entries) {
      final batch = entry.value;
      final List<dynamic> results;
      try {
        final res = await dioClient.post(ApiEndpoints.bibSync(entry.key), data: {
          'handovers': [for (final h in batch) {'participantId': h['participant_id'], 'handedAt': h['handed_at']}],
          'deviceNow': DateTime.now().toUtc().toIso8601String(),
        });
        final body = res.data as Map<String, dynamic>? ?? {};
        results = ((body['data'] as Map<String, dynamic>? ?? body)['results'] as List<dynamic>? ?? const []);
      } catch (e) {
        final err = toAppException(e);
        if (err is NetworkException) break; // next sync
        for (final h in batch) {
          await database.rawUpdate(
            'UPDATE ${AppConstants.pendingHandoversTable} SET retry_count = retry_count + 1, error = ? WHERE id = ?',
            [err.toString(), h['id']],
          );
        }
        continue;
      }
      for (final r in results.cast<Map<String, dynamic>>()) {
        final i = r['index'] as int?;
        if (i == null || i >= batch.length || r['error'] != null) continue;
        await database.delete(AppConstants.pendingHandoversTable, where: 'id = ?', whereArgs: [batch[i]['id']]);
        sent++;
        if (r['result'] == 'ALREADY') conflicts++;
        if (r['result'] == 'REFUSED') refused++;
      }
    }
    return BibSyncReport(sent: sent, conflicts: conflicts, refused: refused);
  }

  /// The phone's list keeps what the server just said (a later scan without network agrees)
  Future<void> _remember(String eventId, BibPickup card) async {
    if (card.checkedInAt == null) return;
    await (await db.database).update(
      AppConstants.raceBibsTable,
      {'checked_in_at': card.checkedInAt!.toUtc().toIso8601String()},
      where: 'id = ? AND event_id = ?',
      whereArgs: [card.id, eventId],
    );
  }

  Future<BibPickup> _localCard(String eventId, String? qrContent, {String? id, bool handedNow = false}) async {
    final participantId = id ?? bibQrParticipantId(qrContent ?? '');
    if (participantId == null) throw const ServerException(message: 'Ce QR n\'est pas un QR de retrait de dossard ZAYA');
    final database = await db.database;
    final rows = await database.query(AppConstants.raceBibsTable, where: 'id = ? AND event_id = ?', whereArgs: [participantId, eventId], limit: 1);
    if (rows.isEmpty) {
      throw const ServerException(message: 'Coureur absent de la liste du téléphone (inscription annulée, transférée, ou liste à mettre à jour)');
    }
    final packs = await database.query(AppConstants.bibPacksTable, where: 'event_id = ?', whereArgs: [eventId], limit: 1);
    return BibPickup.fromLocal(rows.first, certificateRequired: packs.isNotEmpty && packs.first['certificate_required'] == 1, handedNow: handedNow);
  }

  Future<BibPickup> _post(String path, Object? data) async {
    try {
      final response = await dioClient.post(path, data: data);
      final body = response.data as Map<String, dynamic>? ?? {};
      return BibPickup.fromJson(body['data'] as Map<String, dynamic>? ?? body);
    } catch (e) {
      throw toAppException(e);
    }
  }
}
