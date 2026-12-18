#!/bin/sh
# raw/ (from tools/capture.mjs) + game assets → media/. Usage: POSTER=<frame index> sh tools/encode.sh [path/to/game]
set -e
: "${POSTER:?set POSTER to the poster frame index}"
GAME=${1:-../boomtown-game}
OUT=media
mkdir -p "$OUT" fonts
ff() { ffmpeg -loglevel error -y "$@"; }
enc() { # enc <out-basename> <crf> <ffmpeg input args...>
  name=$1 crf=$2; shift 2
  ff "$@" -an -c:v libx264 -crf "$crf" -preset veryslow -profile:v high -pix_fmt yuv420p -movflags +faststart "$OUT/$name.mp4"
}
# AV1 WebM is ~25% smaller at equal SSIM on the hero; on the small loops it isn't, so they stay MP4-only.
webm() { # webm <out-basename> <bitrate> <ffmpeg input args...>
  name=$1 rate=$2; shift 2
  ff "$@" -an -c:v libsvtav1 -b:v "$rate" -preset 6 -pix_fmt yuv420p "$OUT/$name.webm"
}
clip() { echo "-f concat -safe 0 -i raw/scene-$1/frames.txt"; }

# Hero: the street tour (?store=tour, 30 fps PNGs from capture.mjs). Desktop 1080p: H.264 capped at 4 Mbps, AV1 ~3 Mbps. Phones 720p: H.264 capped at 3 Mbps, AV1 ~2.5 Mbps (1.5 Mbps went blocky in the dense downtown).
# CRF with a maxrate cap: flat farmland stays small, the dense city keeps its detail. POSTER is the frame shown before playback.
FRAMES=${FRAMES:-raw/tour/frames}
# VMAF on the 1080p reel: H.264 4 Mbps 89.7 (5: 91.1, 6: 92.1), AV1 3 Mbps 91.0; past ~90 extra bitrate buys little.
enc hero-1080 22 -framerate 30 -i "$FRAMES/%05d.png" -maxrate 4M -bufsize 8M
enc hero 24 -framerate 30 -i "$FRAMES/%05d.png" -vf scale=1280:-2 -maxrate 3M -bufsize 6M
webm hero-1080 3M -framerate 30 -i "$FRAMES/%05d.png"
webm hero 2.5M -framerate 30 -i "$FRAMES/%05d.png" -vf scale=1280:-2
ff -framerate 30 -start_number "$POSTER" -i "$FRAMES/%05d.png" -frames:v 1 raw/hero.png
cwebp -quiet -q 78 raw/hero.png -o "$OUT/hero-1920.webp"
cwebp -quiet -q 75 -resize 1280 0 raw/hero.png -o "$OUT/hero.webp"
# Gallery stills g6–g8 come from the village-to-town growth reel (morning → night), not the hero.
ff -f concat -safe 0 -i raw/grow/frames.txt -vf fps=30,format=yuv420p -c:v libx264 -crf 12 -preset fast raw/grow.mp4

# Feature loops: 4 s forward then reversed, so they loop seamlessly. 640×360.
for n in 1 2 3 4 5; do
  enc "f$n" 30 $(clip $n) -filter_complex "[0]fps=30,trim=3:7,setpts=PTS-STARTPTS,scale=640:-2,split[f][r];[r]reverse[b];[f][b]concat"
  ff -i "$OUT/f$n.mp4" -frames:v 1 raw/f$n.png && cwebp -quiet -q 70 raw/f$n.png -o "$OUT/f$n.webp"
done
# f6 city life (the skyline turning from day to night) and f7 transit (a tram at its stop) are 4 s stretches of the hero tour: tourclip <n> <first frame>.
tourclip() {
  enc "f$1" 30 -framerate 30 -start_number "$2" -i "$FRAMES/%05d.png" -filter_complex "[0]trim=end_frame=120,setpts=PTS-STARTPTS,scale=640:-2,split[f][r];[r]reverse[b];[f][b]concat"
  ff -i "$OUT/f$1.mp4" -frames:v 1 raw/f$1.png && cwebp -quiet -q 70 raw/f$1.png -o "$OUT/f$1.webp"
}
tourclip 6 1460
tourclip 7 530

# Gallery stills: 1280 + 640 WebP. g6–g8 are reel frames: the village, the grown town, the town at night; g9–g10 tour frames: the night skyline, the park.
for t in 2 15.5 23.5; do ff -ss $t -i raw/grow.mp4 -frames:v 1 raw/grow-$t.png; done
i=0
# g9 night skyline and g10 park are hero tour frames; g11–g13 the Meshy building street (?store=meshy stills).
for f in 1800 670 600; do cp "$FRAMES/$(printf %05d "$f").png" raw/tour-$f.png; done
for src in raw/scene-1/end.jpg raw/scene-2/start.jpg raw/scene-3/start.jpg raw/scene-4/end.jpg raw/scene-5/start.jpg raw/grow-2.png raw/grow-15.5.png raw/grow-23.5.png raw/tour-1800.png raw/tour-670.png raw/meshy-1/start.jpg raw/meshy-2/start.jpg raw/meshy-3/start.jpg; do
  i=$((i + 1))
  cwebp -quiet -q 72 -resize 1280 0 "$src" -o "$OUT/g$i.webp"
  cwebp -quiet -q 72 -resize 640 0 "$src" -o "$OUT/g$i-640.webp"
done
# People tab still, cropped 16:9 around the City Hall panel.
cwebp -quiet -q 78 -crop 120 10 1680 945 -resize 1280 0 raw/people/start.jpg -o "$OUT/people.webp"
cwebp -quiet -q 78 -crop 120 10 1680 945 -resize 640 0 raw/people/start.jpg -o "$OUT/people-640.webp"
cwebp -quiet -q 75 -resize 600 0 "$GAME"/store/screenshots/ipad-13-1.jpg -o "$OUT/ipad.webp"
cwebp -quiet -q 75 -resize 1200 0 "$GAME"/store/screenshots/iphone-6.3-1.jpg -o "$OUT/iphone.webp"
cwebp -quiet -q 75 -alpha_q 90 -resize 1100 0 "$GAME"/store/screenshots/framed/iphone-duo-inner-1.png -o "$OUT/duo.webp"

# Hero chip thumbnails: square crops (size x y) of the stills, shown at 32 px.
thumb() { ff -i "$1" -vf "crop=$2:$2:$3:$4,scale=96:96" raw/t$5.png && cwebp -quiet -q 80 raw/t$5.png -o "$OUT/t$5.webp"; }
thumb raw/scene-1/start.jpg 380 700 300 1
thumb raw/scene-2/start.jpg 380 300 330 2
thumb raw/tour-670.png 300 640 780 3
thumb raw/tour-600.png 260 1250 520 4
thumb raw/scene-5/start.jpg 300 1010 520 5
thumb raw/people/start.jpg 330 520 560 6

# Icons, social card, fonts.
cwebp -quiet -q 85 -resize 256 256 "$GAME"/resources/icon.png -o "$OUT/icon.webp"
sips -z 180 180 "$GAME"/resources/icon.png --out apple-touch-icon.png >/dev/null
cp "$GAME"/resources/icon.svg favicon.svg
ff -i raw/scene-1/start.jpg -vf "scale=1200:-2,crop=1200:630" -q:v 6 "$OUT/og.jpg"
cp "$GAME"/public/fonts/inter.woff2 "$GAME"/public/fonts/outfit.woff2 fonts/

du -ch "$OUT"/* | tail -1
