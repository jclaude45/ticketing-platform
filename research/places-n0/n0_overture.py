"""N0 : couverture des lieux Overture pour Kinshasa (catégories ZAYA, liste témoin par le nom)."""
import csv, sys, unicodedata, duckdb

ZAYA = {
  'bar': ['bar','pub','beer_bar','cocktail_bar','wine_bar','sports_bar','beer_garden'],
  'lounge et boîte de nuit': ['lounge','dance_club','night_club','nightlife','karaoke'],
  'restaurant': ['restaurant','casual_eatery','fast_food_restaurant','fine_dining_restaurant','buffet_restaurant','seafood_restaurant','pizzaria','grill','steakhouse','african_restaurant','food_court'],
  'café et snack': ['cafe','coffee_shop','bakery','snack_bar','ice_cream_shop','juice_bar','tea_room','sandwich_shop'],
  'hôtel': ['hotel','lodging','motel','guest_house','resort','bed_and_breakfast','hostel'],
  "salle de fête et d'événements": ['event_space','event_venue','banquet_hall','wedding_venue','convention_center','music_venue','event_or_party_service','auditorium','concert_hall'],
  'église et lieu de culte': ['christian_place_of_worship','religious_organization','place_of_worship','muslim_place_of_worship','church','mosque','cathedral'],
  'stade et salle de sport': ['stadium','stadium_arena','sports_club','gym','sports_and_recreation_venue','fitness_center','sports_complex','arena','swimming_pool'],
  'culture': ['museum','cultural_center','art_gallery','movie_theater','cinema','theater','theatre','arts_and_entertainment','performing_arts_venue','library','historic_site','monument'],
  'plein air': ['park','garden','botanical_garden','zoo','beach','river','plaza','public_square','waterfront','amusement_park','nature_reserve','landmark_and_historical_building'],
}
c = duckdb.connect()
c.sql("CREATE VIEW p AS SELECT * FROM 'data/overture-kinshasa-large.parquet' WHERE addresses[1].country = 'CD'")
rows = c.sql("SELECT id, names.primary, basic_category, taxonomy.primary, taxonomy.hierarchy, confidence, (bbox.ymin+bbox.ymax)/2, (bbox.xmin+bbox.xmax)/2, len(phones)>0 FROM p").fetchall()
def zaya(basic, prim, hier):
  keys = [k for k in [basic, prim, *(hier or [])] if k]
  for z, cats in ZAYA.items():
    if any(k in cats for k in keys): return z
  return None
def norm(s):
  s = unicodedata.normalize('NFD', (s or '').lower())
  return ''.join(ch for ch in s if unicodedata.category(ch) != 'Mn' and (ch.isalnum() or ch == ' ')).split()
def sim(a, b):
  A, B = set(norm(a)), set(norm(b))
  stop = {'de','la','le','du','des','l','d','et','kinshasa','hotel','hôtel','the'}
  A2, B2 = A - stop, B - stop
  return len(A2 & B2) / max(1, len(A2)) if A2 else 0

if __name__ == "__main__":
  counts, high = {}, {}
  for r in rows:
    z = zaya(r[2], r[3], r[4])
    if not z: continue
    counts[z] = counts.get(z, 0) + 1
    if (r[5] or 0) >= 0.7: high[z] = high.get(z, 0) + 1
  print(f"Lieux Overture à Kinshasa (RDC seulement) : {len(rows)}")
  print(f"Dans une catégorie ZAYA : {sum(counts.values())}")
  for z in ZAYA: print(f"  {z:32} {counts.get(z,0):5}   (confiance ≥ 0,7 : {high.get(z,0)})")

  print("\nListe témoin (recherche par le nom ; la position sera comparée quand la liste aura ses coordonnées) :")
  for w in csv.DictReader(open('liste-temoin.csv', encoding='utf-8'), delimiter=';'):
    if not w['nom'].strip(): continue
    best = max(rows, key=lambda r: (sim(w['nom'], r[1]), r[5] or 0))
    s = sim(w['nom'], best[1])
    found = '✓' if s >= 0.99 else ('~' if s >= 0.5 else '✗')
    print(f"  {found} {w['nom'][:38]:38} → {(best[1] or '')[:40]:40} {best[2] or '':22} conf {best[5] or 0:.2f}  ({best[6]:.5f}, {best[7]:.5f})" if s >= 0.5 else f"  ✗ {w['nom']}")
