#!/bin/bash
# Extrait toutes les stations-service suisses du fichier OpenStreetMap Suisse (Geofabrik).
# Ne fait jamais échouer le build.
OUT=${1:-app/src/main/assets/www/data/stations-ch.json}
W=$(mktemp -d)
(
  set -e
  sudo apt-get install -y -qq osmium-tool > /dev/null
  curl -fsSL --retry 3 -o $W/ch.pbf https://download.geofabrik.de/europe/switzerland-latest.osm.pbf
  osmium tags-filter $W/ch.pbf nwr/amenity=fuel -o $W/fuel.pbf --overwrite
  osmium export $W/fuel.pbf -f geojsonseq -a type,id -o $W/fuel.geojsonseq --overwrite
  python3 ci/osm_to_json.py $W/fuel.geojsonseq "$OUT"
) || echo "ATTENTION : stations suisses non générées, APK compilé sans elles"
rm -rf $W
exit 0
