#!/bin/sh
# Makes a sample of each audio and video kind a report can carry (docs/design/reports.md "Audio and video (R13)"), and a
# report that shows them all, for checking which ones the report window (WKWebView) and Chrome play. Needs ffmpeg.
#   sh tools/report-media-samples.sh <out folder> [big]
# With `big`, also a video of about 185 MB (moov at the end, so a player has to ask for ranges) for the seek check
set -eu
OUT="${1:?usage: sh tools/report-media-samples.sh <out folder> [big]}"
mkdir -p "$OUT"
ff() { ffmpeg -loglevel error -y "$@"; }
V="-f lavfi -i testsrc2=size=320x180:rate=25"
A="-f lavfi -i sine=frequency=440:sample_rate=48000"

ff $V $A -t 3 -c:v libx264 -pix_fmt yuv420p -c:a aac "$OUT/h264-aac.mp4"
ff $V $A -t 3 -c:v libx264 -pix_fmt yuv420p -c:a aac "$OUT/h264-aac.mov"
ff $V -t 3 -c:v hevc_videotoolbox -tag:v hvc1 "$OUT/hevc.mov"
ff $V $A -t 3 -c:v libvpx-vp9 -b:v 200k -c:a libopus "$OUT/vp9-opus.webm"
ff $A -t 3 -c:a libopus "$OUT/opus-audio.webm"
# This ffmpeg may lack libvorbis; its own encoder is marked experimental
ff $A -t 3 -ac 2 -c:a vorbis -strict -2 "$OUT/vorbis.ogg"
ff $A -t 3 -c:a libopus "$OUT/opus.ogg"
ff $A -t 3 -c:a libmp3lame "$OUT/sine.mp3"
ff $A -t 3 -c:a aac "$OUT/aac.m4a"
ff $A -t 3 -c:a aac -f adts "$OUT/adts.aac"
ff $A -t 3 "$OUT/pcm.wav"
ff $A -t 3 -c:a flac "$OUT/sine.flac"
if [ "${2:-}" = big ]; then
  ff -f lavfi -i testsrc2=size=1280x720:rate=30 $A -t 80 -c:v libx264 -preset ultrafast -b:v 24M -maxrate 24M -bufsize 48M \
    -pix_fmt yuv420p -c:a aac "$OUT/big.mp4"
fi

{
  echo "# 確かめ用: 音声と動画"
  echo
  echo "形式ごとの見本です。再生できない形式は、代わりの文字と「この形式はここでは再生できません」になります。"
  echo
  for f in h264-aac.mp4 h264-aac.mov hevc.mov vp9-opus.webm opus-audio.webm vorbis.ogg opus.ogg sine.mp3 aac.m4a adts.aac pcm.wav sine.flac; do
    echo "## $f"
    echo
    echo "![$f]($f)"
    echo
  done
  if [ -f "$OUT/big.mp4" ]; then
    echo "## 185 MB の動画（途中へ飛ばして確かめる）"
    echo
    echo "![big.mp4](big.mp4)"
    echo
  fi
  echo "## 取り込めない物"
  echo
  echo "- ![無い画像](missing.png)"
  echo "- ![無い動画](missing.mp4)"
} > "$OUT/report.md"
ls -l "$OUT"
