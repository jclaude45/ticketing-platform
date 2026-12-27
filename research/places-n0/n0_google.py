"""
N0 : la liste témoin trouvée et complétée avec Google Places API (New), pour validation humaine.

  1. Chaque lieu de liste-temoin.csv est cherché par son nom à Kinshasa : position, adresse, type.
  2. Des recherches par catégorie et par commune proposent des bars, lounges et restaurants connus.
  3. Tout va dans data/a-valider.csv, avec un lien Google Maps : la personne qui valide écrit
     « oui » ou « non » dans la colonne valide. Seules les lignes « oui » servent de référence.

Licence : conditions de Google Maps Platform. Ce fichier sert uniquement au test de couverture
(les positions Google peuvent être gardées 30 jours au plus) ; rien de Google n'entre dans la base
ZAYA, sauf le place_id, comme le prévoit le brief. Coût : Text Search Pro, 5 000 appels gratuits
par mois ; ce script en fait environ 80. Clé : GOOGLE_PLACES_KEY dans .env (jamais affichée).
"""
import csv, json, sys, time, urllib.request

KEY = next((l.split('=', 1)[1].strip() for l in open('.env') if l.startswith('GOOGLE_PLACES_KEY=')), '')
if not KEY:
    sys.exit('GOOGLE_PLACES_KEY manque dans .env')
FIELDS = 'places.id,places.displayName,places.location,places.formattedAddress,places.primaryType,places.businessStatus,places.userRatingCount'
# Kinshasa côté RDC (le rectangle évite Brazzaville au nord du fleuve autant que possible)
AREA = {'rectangle': {'low': {'latitude': -4.75, 'longitude': 15.05}, 'high': {'latitude': -4.28, 'longitude': 16.0}}}
MAX_CALLS = 120
calls = 0

def search(text, n=5):
    global calls
    if calls >= MAX_CALLS:
        sys.exit(f'Arrêt : plafond de {MAX_CALLS} appels atteint')
    calls += 1
    body = json.dumps({'textQuery': text, 'languageCode': 'fr', 'regionCode': 'CD', 'pageSize': n, 'locationRestriction': AREA}).encode()
    req = urllib.request.Request('https://places.googleapis.com/v1/places:searchText', data=body, method='POST', headers={
        'Content-Type': 'application/json', 'X-Goog-Api-Key': KEY, 'X-Goog-FieldMask': FIELDS})
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return json.load(r).get('places', [])
    except urllib.error.HTTPError as e:
        sys.exit(f'Google a refusé ({e.code}) : {e.read().decode()[:300]}')

def row(origin, wanted, category, commune, p):
    lat, lon = p['location']['latitude'], p['location']['longitude']
    return {
        'valide': '', 'origine': origin, 'nom_cherche': wanted, 'nom_google': p.get('displayName', {}).get('text', ''),
        'categorie_zaya': category, 'commune': commune, 'latitude': f'{lat:.6f}', 'longitude': f'{lon:.6f}',
        'adresse': p.get('formattedAddress', ''), 'type_google': p.get('primaryType', ''),
        'statut': p.get('businessStatus', ''), 'avis': p.get('userRatingCount', 0),
        'carte': f'https://www.google.com/maps/search/?api=1&query={lat},{lon}&query_place_id={p["id"]}', 'google_place_id': p['id'],
    }

out = []
for w in csv.DictReader(open('liste-temoin.csv', encoding='utf-8'), delimiter=';'):
    name = w['nom'].strip()
    if not name:
        continue
    found = search(f'{name}, Kinshasa', 1)
    if found:
        out.append(row('liste', name, w['categorie_zaya'], w['commune'], found[0]))
    else:
        out.append({'valide': '', 'origine': 'liste', 'nom_cherche': name, 'nom_google': '(introuvable)', 'categorie_zaya': w['categorie_zaya'], 'commune': w['commune']})
    time.sleep(0.1)

# Propositions : les lieux de sortie les plus connus (le plus d'avis) par commune
COMMUNES = ['Gombe', 'Kalamu', 'Limete', 'Ngaliema', 'Lemba', 'Bandalungwa', 'Kintambo', 'Masina', 'Ngiri-Ngiri', 'Barumbu']
seen = {r.get('google_place_id') for r in out}
for commune in COMMUNES:
    for what, category in [('bar', 'bar'), ('lounge boîte de nuit', 'lounge et boîte de nuit'), ('restaurant', 'restaurant')]:
        for p in sorted(search(f'{what} {commune} Kinshasa', 10), key=lambda p: -p.get('userRatingCount', 0))[:3]:
            if p['id'] in seen or p.get('businessStatus') not in (None, 'OPERATIONAL'):
                continue
            seen.add(p['id'])
            out.append(row('proposition', f'{what} {commune}', category, commune, p))
        time.sleep(0.1)

cols = ['valide', 'origine', 'nom_cherche', 'nom_google', 'categorie_zaya', 'commune', 'latitude', 'longitude', 'adresse', 'type_google', 'statut', 'avis', 'carte', 'google_place_id']
with open('data/a-valider.csv', 'w', encoding='utf-8-sig', newline='') as f:
    wr = csv.DictWriter(f, fieldnames=cols, delimiter=';', extrasaction='ignore')
    wr.writeheader()
    wr.writerows(out)
print(f'{len(out)} lignes dans data/a-valider.csv ({calls} appels à Google)')
