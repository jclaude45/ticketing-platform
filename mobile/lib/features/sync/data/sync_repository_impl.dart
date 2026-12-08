import '../../../core/network/network_info.dart';
import '../../scanner/domain/entities/scan_sync_report.dart';
import '../domain/sync_usecase.dart';
import '../../scanner/domain/repositories/scanner_repository.dart';
import '../../events/domain/repositories/events_repository.dart';
import '../../bibs/data/bib_pickup.dart';

class SyncRepositoryImpl {
  final ScannerRepository scannerRepository;
  final EventsRepository eventsRepository;
  final NetworkInfo networkInfo;
  final BibRepository bibRepository;

  const SyncRepositoryImpl({
    required this.scannerRepository,
    required this.eventsRepository,
    required this.networkInfo,
    required this.bibRepository,
  });

  /// Entries and bib hand-overs still on the phone
  Future<int> _pending() async => await scannerRepository.getPendingScanCount() + await bibRepository.pendingCount();

  /// Uploads the offline scans (in batches, until nothing moves), then, with [packs],
  /// downloads / refreshes the ticket lists of the assigned events.
  Future<SyncResult> syncAll({bool packs = true}) async {
    if (!await networkInfo.isConnected) {
      return SyncResult(scans: ScanSyncReport.empty, pending: await _pending());
    }
    var report = ScanSyncReport.empty;
    for (var round = 0; round < 20; round++) {
      final r = await scannerRepository.syncOfflineScans();
      report = ScanSyncReport(
        accepted: report.accepted + r.accepted,
        conflicts: report.conflicts + r.conflicts,
        rejected: report.rejected + r.rejected,
      );
      if (r.sent == 0) break;
    }
    // Bibs handed over without network at a race's pickup desk
    final bibs = await bibRepository.syncPending().catchError((_) => const BibSyncReport());
    var packsRefreshed = false;
    if (packs) {
      try {
        await eventsRepository.prepareOfflinePacks();
        // Races: the runners' list too, for the bib pickup desk without network
        final events = await eventsRepository.getAssignedEvents();
        final cutoff = DateTime.now().subtract(const Duration(hours: 12));
        for (final e in events.where((e) => e.isRace && e.endDate.isAfter(cutoff))) {
          await bibRepository.downloadPack(e.id).catchError((_) {});
        }
        packsRefreshed = true;
      } catch (_) {
        // network lost meanwhile: next attempt
      }
    }
    return SyncResult(scans: report, pending: await _pending(), packsRefreshed: packsRefreshed, bibs: bibs);
  }
}
