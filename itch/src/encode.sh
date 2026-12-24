#!/bin/sh
# Encodes video/frames (from `node itch/src/render.mjs trailer`) into the trailer, the GIF loop and the poster.
# The soundtrack is made the way the game's own menu music is: a fundamental (A1, 55 Hz) and
# harmonics of it (3/2, 4, 6, 8 times), slowly pulsing, in a long echo. No sample, no asset.
set -e
cd "$(dirname "$0")/../video"
D=$(ls frames | wc -l | awk '{printf "%d", ($1 + 29) / 30}')
ffmpeg -loglevel error -y \
 -f lavfi -i "sine=f=55:d=$D" -f lavfi -i "sine=f=82.5:d=$D" -f lavfi -i "sine=f=220:d=$D" \
 -f lavfi -i "sine=f=330:d=$D" -f lavfi -i "sine=f=440:d=$D" \
 -filter_complex "[0]volume=0.55[a];[1]volume=0.34,tremolo=f=0.13:d=0.6[b];[2]volume=0.2,tremolo=f=0.21:d=0.5[c];[3]volume=0.12,tremolo=f=0.17:d=0.8[d];[4]volume=0.09,tremolo=f=0.11:d=0.9[e];[a][b][c][d][e]amix=inputs=5:normalize=0,lowpass=f=1800,aecho=0.8:0.85:600|900:0.35|0.25,volume=1.74,afade=t=in:d=2,afade=t=out:st=$((D-3)):d=3" \
 -c:a pcm_s16le pad.wav
ffmpeg -loglevel error -y -framerate 30 -i frames/f%05d.jpg -i pad.wav -c:v libx264 -preset slow -crf 18 \
 -pix_fmt yuv420p -c:a aac -b:a 160k -shortest -movflags +faststart fallen-trailer-1080p.mp4
# the loop: the dense-fight section, 3.6 s
ffmpeg -loglevel error -y -ss 7.05 -t 3.3 -i fallen-trailer-1080p.mp4 \
 -vf "fps=15,scale=800:-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=128[p];[s1][p]paletteuse=dither=bayer:bayer_scale=4" \
 ../screenshots/11-fight-loop.gif
ffmpeg -loglevel error -y -ss 8 -i fallen-trailer-1080p.mp4 -frames:v 1 -update 1 thumb.jpg
rm -f pad.wav
echo done
