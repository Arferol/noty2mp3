#!/bin/sh
# Sestaví spouštěče a balíček "Noty do MP3.zip" do složky dist/.
set -e
cd "$(dirname "$0")/.."
rm -rf dist && mkdir -p "dist/Noty do MP3"
( cd launcher
  GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o "../dist/Noty do MP3/Noty do MP3.exe" .
  GOOS=linux GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o "../dist/Noty do MP3/noty2mp3-linux" . )
cp -r app "dist/Noty do MP3/app"
cp NÁVOD.txt "dist/Noty do MP3/"
( cd dist && zip -q -r -9 "Noty do MP3.zip" "Noty do MP3" )
echo "Hotovo: dist/Noty do MP3.zip"
