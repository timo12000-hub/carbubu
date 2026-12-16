"""Télécharge toutes les stations-service suisses (OpenStreetMap / Overpass)
et écrit un fichier compact embarqué dans l'APK. N'échoue jamais le build."""
import json, os, sys, time, urllib.parse, urllib.request

OUT = sys.argv[1] if len(sys.argv) > 1 else 'app/src/main/assets/www/data/stations-ch.json'
Q = '[out:json][timeout:180];area["ISO3166-1"="CH"][admin_level=2]->.ch;nwr(area.ch)["amenity"="fuel"];out center tags;'
ENDPOINTS = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.private.coffee/api/interpreter',
    'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
]
KEEP = {'brand', 'name', 'operator', 'addr:street', 'addr:housenumber', 'addr:postcode', 'addr:city',
        'opening_hours', 'compressed_air', 'car_wash', 'shop', 'toilets', 'atm', 'automated', 'self_service',
        'fuel:diesel', 'fuel:octane_95', 'fuel:octane_98', 'fuel:e5', 'fuel:e10', 'fuel:lpg', 'fuel:e85',
        'fuel:adblue', 'highway', 'payment:cards'}

data = None
for attempt in range(2):
    for ep in ENDPOINTS:
        try:
            req = urllib.request.Request(ep, data=urllib.parse.urlencode({'data': Q}).encode(),
                                         headers={'User-Agent': 'Carbubu/1.0 (github.com/timo12000-hub/carbubu)'})
            with urllib.request.urlopen(req, timeout=240) as r:
                d = json.loads(r.read().decode('utf-8'))
            n = len(d.get('elements', []))
            print(ep, n, 'stations')
            if n > 1000:
                data = d
                break
        except Exception as e:
            print('échec', ep, e)
    if data:
        break
    time.sleep(20)

if not data:
    print('ATTENTION : stations suisses non téléchargées, APK compilé sans elles')
    sys.exit(0)

out = []
for el in data['elements']:
    c = el.get('center') or {}
    lat, lon = el.get('lat', c.get('lat')), el.get('lon', c.get('lon'))
    if lat is None:
        continue
    out.append({'id': el['type'][0] + str(el['id']), 'la': round(lat, 5), 'lo': round(lon, 5),
                't': {k: v for k, v in (el.get('tags') or {}).items() if k in KEEP}})
os.makedirs(os.path.dirname(OUT), exist_ok=True)
json.dump({'updated': time.strftime('%Y-%m-%d'), 'count': len(out), 'stations': out},
          open(OUT, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
print('écrit', len(out), 'stations dans', OUT)
