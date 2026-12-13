#!/bin/sh
# One-time: create a self-signed "Murmur Local Signing" code-signing certificate
# in the login keychain, so rebuilt copies of Murmur keep their macOS permissions.
set -e
NAME="${MURMUR_SIGN_IDENTITY:-Murmur Local Signing}"
if security find-identity -p codesigning | grep -q "\"$NAME\""; then echo "\"$NAME\" already exists"; exit 0; fi
DIR=$(mktemp -d); trap 'rm -rf "$DIR"' EXIT
cat > "$DIR/cfg" <<CFG
[req]
distinguished_name=dn
x509_extensions=ext
prompt=no
[dn]
CN=$NAME
[ext]
basicConstraints=critical,CA:false
keyUsage=critical,digitalSignature
extendedKeyUsage=critical,codeSigning
CFG
/usr/bin/openssl req -x509 -newkey rsa:2048 -nodes -keyout "$DIR/key.pem" -out "$DIR/cert.pem" -days 3650 -config "$DIR/cfg"
PW=$(/usr/bin/openssl rand -hex 16)
/usr/bin/openssl pkcs12 -export -inkey "$DIR/key.pem" -in "$DIR/cert.pem" -name "$NAME" -out "$DIR/id.p12" -passout "pass:$PW"
security import "$DIR/id.p12" -k "$HOME/Library/Keychains/login.keychain-db" -P "$PW" -T /usr/bin/codesign
echo "Created \"$NAME\""
