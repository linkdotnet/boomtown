#!/bin/sh
# raw/trailer/trailer.mp4 (from tools/trailer.mjs) → media/trailer*. Usage: POSTER=<seconds> sh tools/encode-trailer.sh
set -e
: "${POSTER:?set POSTER to the poster time in seconds}"
SRC=raw/trailer/trailer.mp4
OUT=media
ff() { ffmpeg -loglevel error -y "$@"; }
ff -i $SRC -an -c:v libx264 -crf 22 -preset veryslow -profile:v high -pix_fmt yuv420p -maxrate 4M -bufsize 8M -movflags +faststart $OUT/trailer-1080.mp4
ff -i $SRC -an -vf scale=1280:-2 -c:v libx264 -crf 24 -preset veryslow -profile:v high -pix_fmt yuv420p -maxrate 3M -bufsize 6M -movflags +faststart $OUT/trailer.mp4
ff -i $SRC -an -c:v libsvtav1 -b:v 3M -preset 6 -pix_fmt yuv420p $OUT/trailer-1080.webm
ff -i $SRC -an -vf scale=1280:-2 -c:v libsvtav1 -b:v 2.5M -preset 6 -pix_fmt yuv420p $OUT/trailer.webm
ff -ss "$POSTER" -i $SRC -frames:v 1 raw/trailer-poster.png
cwebp -quiet -q 75 -resize 1280 0 raw/trailer-poster.png -o $OUT/trailer.webp
du -h $OUT/trailer*
