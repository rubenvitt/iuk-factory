#!/usr/bin/env bash
# Ersatz für `claude` in Tests. Das Verhalten steht im Prompt ($2), weil der Worker dem Kindprozess
# nur eine feste Liste von Umgebungsvariablen mitgibt, z. B.
# "fixture=ok.jsonl exit=0 commit=1 sleep=30 envdump=/pfad args=/pfad bg=/pfad" (bg: Enkelprozess, PID in Datei).
set -eu
dir=$(cd "$(dirname "$0")" && pwd)
fixture="" code=0 commit="" pause="" envdump="" argsdump="" bg=""
for kv in $2; do
  case $kv in
    fixture=*) fixture=${kv#fixture=} ;;
    exit=*) code=${kv#exit=} ;;
    commit=*) commit=1 ;;
    sleep=*) pause=${kv#sleep=} ;;
    envdump=*) envdump=${kv#envdump=} ;;
    args=*) argsdump=${kv#args=} ;;
    bg=*) bg=${kv#bg=} ;;
  esac
done
if [ -n "$envdump" ]; then env > "$envdump"; fi
if [ -n "$argsdump" ]; then printf '%s\n' "$@" > "$argsdump"; fi
if [ -n "$commit" ]; then
  echo "Änderung" > change.txt
  git add change.txt
  git commit -qm "Änderung"
fi
if [ -n "$bg" ]; then sleep 30 & echo $! > "$bg"; fi
if [ -n "$fixture" ]; then cat "$dir/$fixture"; fi
if [ -n "$pause" ]; then exec sleep "$pause"; fi
exit "$code"
