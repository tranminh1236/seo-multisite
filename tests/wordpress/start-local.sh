#!/usr/bin/env bash
set -euo pipefail
root_dir="$(cd "$(dirname "$0")/../.." && pwd)"
cli_bin="$(python3 -c 'import os,shutil; print(os.path.realpath(shutil.which("wp")))')"
docker network create haddock-wp-test >/dev/null
docker run -d --name haddock-wp-db --network haddock-wp-test -e MYSQL_ROOT_PASSWORD=local-only -v "$root_dir/tests/wordpress/init.sql:/docker-entrypoint-initdb.d/init.sql:ro" mysql:8.4 >/dev/null
for attempt in {1..30}; do
  if docker exec haddock-wp-db mysqladmin ping -h localhost -plocal-only >/dev/null 2>&1; then break; fi
  sleep 2
done
for site in a b; do
  port=8081; database=wp_a
  if [ "$site" = b ]; then port=8082; database=wp_b; fi
  docker run -d --name "haddock-wp-$site" --network haddock-wp-test -p "127.0.0.1:$port:80" -e WORDPRESS_DB_HOST=haddock-wp-db -e WORDPRESS_DB_USER=root -e WORDPRESS_DB_PASSWORD=local-only -e WORDPRESS_DB_NAME="$database" wordpress:php8.3-apache >/dev/null
  docker cp "$cli_bin" "haddock-wp-$site:/tmp/wp-cli.phar"
  for attempt in {1..30}; do
    if docker exec -w /var/www/html "haddock-wp-$site" php /tmp/wp-cli.phar core is-installed --allow-root >/dev/null 2>&1; then break; fi
    if docker exec -w /var/www/html "haddock-wp-$site" php /tmp/wp-cli.phar core install --url="http://127.0.0.1:$port" --title="Local $site" --admin_user=editor --admin_password=local-test-password-123 --admin_email=test@example.org --skip-email --allow-root >/dev/null 2>&1; then break; fi
    sleep 2
  done
  docker exec -w /var/www/html "haddock-wp-$site" php /tmp/wp-cli.phar rewrite structure '/%postname%/' --allow-root >/dev/null
  docker cp "$root_dir/tests/wordpress/.htaccess" "haddock-wp-$site:/var/www/html/.htaccess"
  docker exec "haddock-wp-$site" mkdir -p /var/www/html/wp-content/mu-plugins
  docker cp "$root_dir/tests/wordpress/local-fixture.php" "haddock-wp-$site:/var/www/html/wp-content/mu-plugins/local-fixture.php"
  password="$(docker exec -w /var/www/html "haddock-wp-$site" php /tmp/wp-cli.phar user application-password create editor haddock-test --porcelain --allow-root 2>/dev/null | tail -1)"
  if [ "$site" = a ]; then export APP_PASSWORD_A="$password"; else export APP_PASSWORD_B="$password"; fi
done
export ROOT_DIR="$root_dir"
python3 - <<'PY'
import os
from pathlib import Path
root=Path(os.environ['ROOT_DIR'])
s=(root/'.dev.vars.example').read_text().replace('replace-me',os.environ['APP_PASSWORD_A'],1).replace('replace-me',os.environ['APP_PASSWORD_B'],1)
(root/'.dev.vars').write_text(s)
PY
printf 'Two disposable WordPress sites are ready on ports 8081 and 8082; secrets are in ignored .dev.vars.\n'
