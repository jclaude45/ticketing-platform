"""
N0 : mesure d'Overture et de Foursquare contre les lieux validés (« oui ») de data/a-valider.csv.
Pour chaque lieu validé, on cherche dans chaque source le lieu le plus ressemblant par le nom
dans un rayon de 1 km, puis on note s'il est présent et à quelle distance de la position validée.
Présent = nom ressemblant (sim ≥ 0,6) à 1 km au plus ; juste = à 100 m au plus.
"""
import csv, math, sys, duckdb
sys.path.insert(0, '.')
from n0_overture import norm, sim

def dist(a, b, c, d):
    r = math.radians
    x = (r(d) - r(b)) * math.cos(r((a + c) / 2))
    return 6371000 * math.hypot(x, r(c) - r(a))

c = duckdb.connect()
ov = c.sql("SELECT names.primary, (bbox.ymin+bbox.ymax)/2, (bbox.xmin+bbox.xmax)/2 FROM 'data/overture-kinshasa-large.parquet' WHERE addresses[1].country = 'CD'").fetchall()
fsq = c.sql("SELECT name, latitude, longitude, date_closed FROM 'data/fsq-kinshasa.parquet'").fetchall()
sources = {'Overture': [(n, la, lo) for n, la, lo in ov if n], 'Foursquare': [(n, la, lo) for n, la, lo, closed in fsq if n and not closed]}

ok = [r for r in csv.DictReader(open('data/a-valider.csv', encoding='utf-8-sig'), delimiter=';') if r['valide'].strip().lower() == 'oui']
stats = {s: [0, 0] for s in sources}
both_missing = []
print(f'{len(ok)} lieux validés\n')
print(f"{'lieu':40} {'Overture':>12} {'Foursquare':>12}")
for r in ok:
    la, lo = float(r['latitude']), float(r['longitude'])
    names = {r['nom_google'], r['nom_cherche']} if r['origine'] == 'liste' else {r['nom_google']}
    cells, found_any = [], False
    for s, places in sources.items():
        best = None
        for n, pla, plo in places:
            d = dist(la, lo, pla, plo)
            if d > 1000:
                continue
            score = max(sim(n, x) for x in names)
            if score >= 0.6 and (best is None or (score, -d) > (best[0], -best[1])):
                best = (score, d)
        if best:
            found_any = True
            stats[s][0] += 1
            stats[s][1] += best[1] <= 100
            cells.append(f'{best[1]:.0f} m')
        else:
            cells.append('absent')
    if not found_any:
        both_missing.append(r['nom_google'])
    print(f"{r['nom_google'][:40]:40} {cells[0]:>12} {cells[1]:>12}")

print()
for s, (present, exact) in stats.items():
    print(f'{s:11} présent {present}/{len(ok)} ({100*present/len(ok):.0f} %), à 100 m ou moins {exact}/{len(ok)} ({100*exact/len(ok):.0f} %)')
union = len(ok) - len(both_missing)
print(f'Les deux ensemble : {union}/{len(ok)} ({100*union/len(ok):.0f} %)')
print('Absents des deux :', ', '.join(both_missing) or 'aucun')
