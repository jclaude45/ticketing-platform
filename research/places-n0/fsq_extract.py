"""Extrait de Foursquare Open Source Places (Apache 2.0, NOTICE dans data/FSQ-NOTICE.txt) : les lieux de Kinshasa."""
import os, sys, time, duckdb
token = next(l.split('=',1)[1].strip() for l in open('.env') if l.startswith('HF_TOKEN='))
c = duckdb.connect()
c.sql("INSTALL httpfs; LOAD httpfs;")
c.sql(f"CREATE SECRET hf (TYPE huggingface, TOKEN '{token}')")
base = 'hf://datasets/foursquare/fsq-os-places/release/dt=2026-12-17/places/parquet'
files = sys.argv[1] if len(sys.argv) > 1 else '*'
t = time.time()
if files == 'schema':
    print(c.sql(f"DESCRIBE SELECT * FROM '{base}/places_000000.parquet'").fetchall()); sys.exit()
c.sql(f"""COPY (SELECT * FROM read_parquet('{base}/places_{files}.parquet')
  WHERE country = 'CD' AND latitude BETWEEN -4.75 AND -4.20 AND longitude BETWEEN 15.05 AND 16.0)
  TO 'data/fsq-kinshasa{'' if files=='*' else '-'+files}.parquet' (FORMAT parquet)""")
print('ok', round(time.time()-t), 's', c.sql(f"SELECT count(*) FROM 'data/fsq-kinshasa{'' if files=='*' else '-'+files}.parquet'").fetchall())
