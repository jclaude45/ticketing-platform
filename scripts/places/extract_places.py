"""
Extraction mensuelle des lieux de Kinshasa pour places.cli (brief, section 4).

Lit Overture Maps (thème Places, GeoParquet) et Foursquare Open Source Places (Hugging Face)
pour le rectangle de Kinshasa et écrit un fichier NDJSON : une fiche par ligne, avec sa source,
son identifiant, sa licence et ses valeurs brutes. Les filtres (fermés, 24 mois, confiance) et la
fusion des doublons sont faits par places.cli, avec ses paramètres.

  python3 -m venv .venv && .venv/bin/pip install duckdb overturemaps
  HF_TOKEN=... .venv/bin/python -I extract_places.py --overture 2026-12-16.0 --fsq 2026-12-17 -o places.ndjson

HF_TOKEN : jeton Hugging Face (lecture) ayant accepté les conditions de foursquare/fsq-os-places.
Aucune donnée OpenStreetMap n'est lue (brief : pas d'OSM sans validation).
"""
import argparse, json, os, subprocess, sys, tempfile
import duckdb

BBOX = (15.05, -4.75, 16.0, -4.20)  # ouest, sud, est, nord


def social_links(urls):
    """{facebook: url, instagram: url...} d'après le domaine de chaque lien"""
    out = {}
    for u in urls or []:
        for name in ('facebook', 'instagram', 'tiktok', 'twitter', 'x.com', 'youtube', 'linkedin'):
            if name in u.lower():
                out.setdefault('x' if name == 'x.com' else name, u)
                break
    return out or None


def overture(release, out, local=None):
    with tempfile.TemporaryDirectory() as tmp:
        path = local or os.path.join(tmp, 'places.parquet')
        if not local:
            cli = os.path.join(os.path.dirname(sys.executable), 'overturemaps')
            subprocess.run([cli, 'download', f'--bbox={",".join(map(str, BBOX))}',
                            '-f', 'geoparquet', '-t', 'place', '-r', release, '-o', path], check=True)
        c = duckdb.connect()
        rows = c.sql(f"""
          SELECT id, names.primary, basic_category, taxonomy.primary, confidence,
                 (bbox.ymin + bbox.ymax) / 2, (bbox.xmin + bbox.xmax) / 2,
                 addresses[1].freeform, addresses[1].locality, phones[1], websites[1], socials,
                 sources, operating_status
          FROM '{path}' WHERE addresses[1].country = 'CD'
        """).fetchall()
    n = 0
    for (pid, name, basic, primary, conf, lat, lon, addr, loc, phone, web, socials, sources, op) in rows:
        datasets = [s['dataset'] for s in (sources or [])]
        licenses = [s.get('license') for s in (sources or []) if s.get('license')]
        updated = max((s.get('update_time') or '' for s in (sources or [])), default='') or None
        cats = '|'.join(k for k in [basic, primary] if k)
        out.write(json.dumps({
            'source': 'overture', 'sourceId': pid, 'name': name, 'sourceCategory': cats or None,
            'latitude': lat, 'longitude': lon, 'address': addr, 'locality': loc, 'phone': phone, 'website': web,
            'socials': social_links(socials),
            'confidence': conf, 'updatedAt': updated, 'closed': op in ('permanently_closed', 'closed'),
            # Licence par lieu, telle qu'Overture la donne (CDLA Permissive 2.0, Apache 2.0...)
            'license': licenses[0] if licenses else 'CDLA-Permissive-2.0',
            'raw': {'basic_category': basic, 'taxonomy': primary, 'datasets': datasets, 'release': release},
        }, ensure_ascii=False) + '\n')
        n += 1
    return n


def foursquare(dt, out, local=None):
    c = duckdb.connect()
    if local:
        files = f"'{local}'"
    else:
        token = os.environ.get('HF_TOKEN')
        if not token:
            sys.exit('HF_TOKEN manque (jeton Hugging Face)')
        c.sql('INSTALL httpfs; LOAD httpfs;')
        c.sql(f"CREATE SECRET hf (TYPE huggingface, TOKEN '{token}')")
        files = f"'hf://datasets/foursquare/fsq-os-places/release/dt={dt}/places/parquet/places_*.parquet'"
    w, s, e, n_ = BBOX
    rows = c.sql(f"""
      SELECT fsq_place_id, name, latitude, longitude, address, locality, tel, website, instagram, facebook_id,
             fsq_category_labels, date_refreshed, date_closed
      FROM read_parquet({files})
      WHERE country = 'CD' AND latitude BETWEEN {s} AND {n_} AND longitude BETWEEN {w} AND {e}
    """).fetchall()
    n = 0
    for (pid, name, lat, lon, addr, loc, tel, web, insta, fb, labels, refreshed, closed) in rows:
        socials = {}
        if insta: socials['instagram'] = f'https://instagram.com/{insta}'
        if fb: socials['facebook'] = f'https://facebook.com/{fb}'
        out.write(json.dumps({
            'source': 'fsq_os', 'sourceId': pid, 'name': name, 'sourceCategory': (labels or [None])[0],
            'latitude': lat, 'longitude': lon, 'address': addr, 'locality': loc, 'phone': tel, 'website': web,
            'socials': socials or None, 'updatedAt': refreshed, 'closed': bool(closed), 'license': 'Apache-2.0',
            'raw': {'labels': labels, 'date_refreshed': refreshed, 'release': dt},
        }, ensure_ascii=False) + '\n')
        n += 1
    return n


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--overture', required=True, help='version Overture, ex. 2026-12-16.0')
    ap.add_argument('--fsq', required=True, help='version Foursquare OS Places (dt), ex. 2026-12-17')
    ap.add_argument('--overture-file', help='fichier GeoParquet Overture déjà téléchargé (sinon téléchargement)')
    ap.add_argument('--fsq-file', help='fichier Parquet Foursquare déjà extrait (sinon lecture sur Hugging Face)')
    ap.add_argument('-o', '--output', default='places.ndjson')
    a = ap.parse_args()
    with open(a.output, 'w', encoding='utf-8') as out:
        print('Overture :', overture(a.overture, out, a.overture_file))
        print('Foursquare :', foursquare(a.fsq, out, a.fsq_file))
    print('Écrit :', a.output, '— gardez le fichier NOTICE de Foursquare avec les données (Apache 2.0)')
