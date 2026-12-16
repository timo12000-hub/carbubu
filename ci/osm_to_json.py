import json, os, sys, time
src, out = sys.argv[1], sys.argv[2]
KEEP = {'brand', 'name', 'operator', 'addr:street', 'addr:housenumber', 'addr:postcode', 'addr:city',
        'opening_hours', 'compressed_air', 'car_wash', 'shop', 'toilets', 'atm', 'automated', 'self_service',
        'fuel:diesel', 'fuel:octane_95', 'fuel:octane_98', 'fuel:e5', 'fuel:e10', 'fuel:lpg', 'fuel:e85',
        'fuel:adblue', 'highway', 'payment:cards'}

def pts(g):
    t, c = g['type'], g['coordinates']
    if t == 'Point': return [c]
    if t in ('LineString', 'MultiPoint'): return c
    if t in ('Polygon', 'MultiLineString'): return [p for r in c for p in r]
    if t == 'MultiPolygon': return [p for poly in c for r in poly for p in r]
    return []

res, seen = [], set()
for line in open(src, encoding='utf-8'):
    line = line.strip().lstrip('\x1e')
    if not line: continue
    f = json.loads(line)
    p = f.get('properties') or {}
    if p.get('amenity') != 'fuel': continue
    ps = pts(f['geometry'])
    if not ps: continue
    lon = sum(x[0] for x in ps) / len(ps); lat = sum(x[1] for x in ps) / len(ps)
    oid = str(p.get('@type', 'n'))[0] + str(p.get('@id', len(res)))
    if oid in seen: continue
    seen.add(oid)
    res.append({'id': oid, 'la': round(lat, 5), 'lo': round(lon, 5), 't': {k: v for k, v in p.items() if k in KEEP}})
os.makedirs(os.path.dirname(out), exist_ok=True)
json.dump({'updated': time.strftime('%Y-%m-%d'), 'count': len(res), 'stations': res},
          open(out, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
print('écrit', len(res), 'stations suisses dans', out, os.path.getsize(out) // 1024, 'Ko')
