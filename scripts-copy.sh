#!/bin/bash
cd "$(dirname "$0")"
rm -rf www && mkdir -p www
cp -r index.html manifest.webmanifest sw.js css js icons fonts demo www/
