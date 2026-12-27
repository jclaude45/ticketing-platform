"""N0 : Foursquare OS Places face à Overture, par catégorie ZAYA, et lieux ajoutés par la fusion."""
import sys, os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import csv, math, unicodedata, duckdb
from n0_overture import ZAYA, zaya, norm, sim, rows as ov
FSQ_MAP = [('Night Club','lounge et boîte de nuit'),('Lounge','lounge et boîte de nuit'),('Bar','bar'),('Beer Garden','bar'),('Pub','bar'),
  ('Café','café et snack'),('Coffee','café et snack'),('Bakery','café et snack'),('Snack','café et snack'),('Ice Cream','café et snack'),
  ('Restaurant','restaurant'),('Lodging','hôtel'),('Hotel','hôtel'),('Event Space','salle de fête et d\'événements'),('Music Venue','salle de fête et d\'événements'),
  ('Spiritual Center','église et lieu de culte'),('Stadium','stade et salle de sport'),('Gym','stade et salle de sport'),('Sports and Recreation','stade et salle de sport'),
  ('Museum','culture'),('Movie Theater','culture'),('Art Gallery','culture'),('Cultural Center','culture'),('Performing Arts','culture'),('Arts and Entertainment','culture'),
  ('Park','plein air'),('Garden','plein air'),('Zoo','plein air'),('Plaza','plein air'),('Beach','plein air'),('Waterfront','plein air')]
def fz(labels):
    for lbl in labels or []:
        for k, z in FSQ_MAP:
            if k in lbl: return z
    return None
c = duckdb.connect()
fsq = c.sql("SELECT fsq_place_id, name, latitude, longitude, fsq_category_labels, date_refreshed, date_closed FROM 'data/fsq-kinshasa.parquet'").fetchall()
def dist(a, b, c2, d):
    return 6371000 * math.hypot(math.radians(d - b) * math.cos(math.radians((a + c2) / 2)), math.radians(c2 - a))
ovz = [(r, zaya(r[2], r[3], r[4])) for r in ov]
stats = {z: [0, 0, 0] for z in ZAYA}  # fsq total open, fsq fresh (<=24 mois), fresh not in overture
for f in fsq:
    z = fz(f[4])
    if not z or f[6]: continue
    stats[z][0] += 1
    if (f[5] or '') < '2024-12-27': continue
    stats[z][1] += 1
    dup = any(dist(f[2], f[3], r[6], r[7]) < 50 and sim(f[1], r[1]) >= 0.6 for r, _ in ovz if abs(r[6]-f[2]) < 0.001 and abs(r[7]-f[3]) < 0.001)
    if not dup: stats[z][2] += 1
ovc = {}
for r, z in ovz:
    if z: ovc[z] = ovc.get(z, 0) + 1
print(f"Foursquare à Kinshasa : {len(fsq)} lieux, dont {sum(1 for f in fsq if f[6])} fermés et {sum(1 for f in fsq if not f[6] and (f[5] or '') >= '2024-12-27')} ouverts et mis à jour depuis moins de 24 mois")
print(f"{'catégorie':32} {'Overture':>8} {'FSQ':>6} {'FSQ récents':>12} {'ajoutés':>8} {'fusion':>7}")
for z in ZAYA:
    o = ovc.get(z, 0); t, fr, new = stats[z]
    print(f"{z:32} {o:8} {t:6} {fr:12} {new:8} {o+new:7}")
print("\nListe témoin dans Foursquare :")
for w in csv.DictReader(open('liste-temoin.csv', encoding='utf-8'), delimiter=';'):
    if not w['nom'].strip(): continue
    best = max(fsq, key=lambda f: sim(w['nom'], f[1]))
    s = sim(w['nom'], best[1])
    print(f"  {'✓' if s>=0.99 else '~' if s>=0.5 else '✗'} {w['nom'][:38]:38}" + (f" → {best[1][:40]:40} maj {(best[5] or '')[:7]}{' FERMÉ' if best[6] else ''}" if s >= 0.5 else ''))
