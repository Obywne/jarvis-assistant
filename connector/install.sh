#!/bin/sh
# Connecteur JARVIS pour macOS et Linux : installation en une commande.
#
#   curl -fsSL https://github.com/Obywne/jarvis-assistant/releases/latest/download/install.sh | sh
#
# Ce script n'utilise pas les droits administrateur. Il installe tout dans
# ~/.jarvis-connector : le connecteur, et Node (le moteur qui le fait tourner)
# s'il n'est pas deja sur ce poste en version 20 ou plus. Chaque fichier
# telecharge est compare a son empreinte avant d'etre utilise.
set -eu

DIR="$HOME/.jarvis-connector"
RELEASE="https://github.com/Obywne/jarvis-assistant/releases/latest/download"
NODE_VERSION="v20.18.1"

say() { printf '%s\n' "$*"; }
fail() { printf 'Erreur : %s\n' "$*" >&2; exit 1; }

command -v curl >/dev/null 2>&1 || fail "curl est necessaire."
command -v tar >/dev/null 2>&1 || fail "tar est necessaire."

# Empreinte SHA-256 d'un fichier, avec l'outil present sur ce systeme.
sha256() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1
  else shasum -a 256 "$1" | cut -d' ' -f1
  fi
}

case "$(uname -s)" in
  Linux) OS="linux" ;;
  Darwin) OS="darwin" ;;
  *) fail "systeme non pris en charge : $(uname -s). Ce script est pour macOS et Linux." ;;
esac
case "$(uname -m)" in
  x86_64|amd64) ARCH="x64" ;;
  aarch64|arm64) ARCH="arm64" ;;
  *) fail "processeur non pris en charge : $(uname -m)." ;;
esac

mkdir -p "$DIR"
cd "$DIR"

# --- Node : celui du systeme s'il convient, sinon la version officielle, dans ce dossier.
NODE=""
if command -v node >/dev/null 2>&1 && node -e 'process.exit(+process.versions.node.split(".")[0] >= 20 ? 0 : 1)' 2>/dev/null; then
  NODE="$(command -v node)"
  say "Node present sur ce poste : $("$NODE" --version)."
elif [ -x "$DIR/node/bin/node" ]; then
  NODE="$DIR/node/bin/node"
else
  case "$OS-$ARCH" in
    linux-x64)    SUM="259e5a8bf2e15ecece65bd2a47153262eda71c0b2c9700d5e703ce4951572784" ;;
    linux-arm64)  SUM="73cd297378572e0bc9dfc187c5ec8cca8d43aee6a596c10ebea1ed5f9ec682b6" ;;
    darwin-x64)   SUM="c5497dd17c8875b53712edaf99052f961013cedc203964583fc0cfc0aaf93581" ;;
    darwin-arm64) SUM="9e92ce1032455a9cc419fe71e908b27ae477799371b45a0844eedb02279922a4" ;;
  esac
  ARCHIVE="node-$NODE_VERSION-$OS-$ARCH.tar.gz"
  say "Telechargement de Node $NODE_VERSION (une seule fois)..."
  curl -fsSL -o "$ARCHIVE" "https://nodejs.org/dist/$NODE_VERSION/$ARCHIVE"
  [ "$(sha256 "$ARCHIVE")" = "$SUM" ] || { rm -f "$ARCHIVE"; fail "l'archive de Node ne correspond pas a son empreinte officielle : elle a ete refusee."; }
  rm -rf node
  mkdir node
  tar -xzf "$ARCHIVE" -C node --strip-components=1
  rm -f "$ARCHIVE"
  NODE="$DIR/node/bin/node"
fi

# --- Le connecteur, verifie contre l'empreinte publiee avec lui.
say "Telechargement du connecteur JARVIS..."
curl -fsSL -o jarvis-connector.cjs.new "$RELEASE/jarvis-connector.cjs"
curl -fsSL -o jarvis-connector.cjs.sha256 "$RELEASE/jarvis-connector.cjs.sha256"
[ "$(sha256 jarvis-connector.cjs.new)" = "$(cut -d' ' -f1 jarvis-connector.cjs.sha256)" ] || { rm -f jarvis-connector.cjs.new; fail "le connecteur ne correspond pas a son empreinte : il a ete refuse."; }
mv jarvis-connector.cjs.new jarvis-connector.cjs
rm -f jarvis-connector.cjs.sha256

# --- Une commande pratique pour la suite.
cat > "$DIR/jarvis-connector" <<EOF
#!/bin/sh
exec "$NODE" "$DIR/jarvis-connector.cjs" "\$@"
EOF
chmod +x "$DIR/jarvis-connector"

# --- Appairage. Le script arrive par un tube : les reponses se lisent sur le terminal.
if [ -r /dev/tty ]; then
  "$NODE" "$DIR/jarvis-connector.cjs" pair </dev/tty
else
  say ""
  say "Installation terminee. Pour relier ce poste a votre JARVIS :"
  say "  $DIR/jarvis-connector pair"
fi
