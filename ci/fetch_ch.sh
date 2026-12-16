#!/bin/bash
# Prépare data/stations-ch.json pour l'APK. Ne fait jamais échouer le build.
OUT=${1:-app/src/main/assets/www/data/stations-ch.json}
mkdir -p "$(dirname "$OUT")"
W=$(mktemp -d)
# 1. Reprendre la liste publiée avec la dernière version (rapide et fiable)
gh release download -R "$GITHUB_REPOSITORY" --pattern stations-ch.json -D $W 2>/dev/null && cp $W/stations-ch.json "$OUT"
if [ -f "$OUT" ]; then
  AGE=$(python3 -c "import json,datetime;d=json.load(open('$OUT'))['updated'];print((datetime.date.today()-datetime.date.fromisoformat(d)).days)")
  echo "Liste existante : $AGE jour(s)"
  [ "$AGE" -lt 7 ] && { rm -rf $W; exit 0; }
fi
# 2. Rafraîchir : Overpass puis Geofabrik, avec limites de temps
if timeout 420 python3 ci/fetch_overpass.py $W/new.json && [ -f $W/new.json ]; then
  cp $W/new.json "$OUT"
else
  (
    set -e
    timeout 120 sudo apt-get install -y -qq osmium-tool > /dev/null
    curl -fsSL --max-time 300 -o $W/ch.pbf https://download.geofabrik.de/europe/switzerland-latest.osm.pbf
    timeout 120 osmium tags-filter $W/ch.pbf nwr/amenity=fuel -o $W/fuel.pbf --overwrite
    timeout 120 osmium export $W/fuel.pbf -f geojsonseq -a type,id -o $W/fuel.geojsonseq --overwrite
    python3 ci/osm_to_json.py $W/fuel.geojsonseq $W/new.json
  ) && cp $W/new.json "$OUT" || echo "ATTENTION : liste suisse non rafraîchie"
fi
rm -rf $W
exit 0
