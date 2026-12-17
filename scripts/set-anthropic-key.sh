#!/usr/bin/env bash
# Đặt ANTHROPIC_API_KEY cho Trợ lý AI trên VPS rồi khởi động lại Thời Đại Work.
# Cách dùng (trên VPS):  sudo bash scripts/set-anthropic-key.sh
# Key được nhập ẩn, không in ra màn hình, không lưu vào lịch sử lệnh.
set -euo pipefail

SERVICE="${SERVICE:-thoidai-work}"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:3001/login}"

if [[ $EUID -ne 0 ]]; then
  echo "Hãy chạy bằng sudo: sudo bash $0" >&2
  exit 1
fi

# 1) Tìm file env mà service đang dùng.
env_file=""
env_files="$(systemctl show -p EnvironmentFiles --value "$SERVICE" 2>/dev/null || true)"
for candidate in $env_files; do
  candidate="${candidate#-}"
  [[ "$candidate" == /* && "$candidate" != "(ignore_errors=yes)" ]] || continue
  if [[ -f "$candidate" ]]; then env_file="$candidate"; break; fi
done
if [[ -z "$env_file" ]]; then
  workdir="$(systemctl show -p WorkingDirectory --value "$SERVICE" 2>/dev/null || true)"
  workdir="${workdir:-/opt/thoidai-work}"
  env_file="$workdir/.env.production"
fi
env_file="$(readlink -f "$env_file")"
echo "File cấu hình: $env_file"

# 2) Nhập key (ẩn).
read -r -s -p "Dán ANTHROPIC_API_KEY rồi nhấn Enter: " key
echo
key="$(printf '%s' "$key" | tr -d '[:space:]')"
if [[ ! "$key" =~ ^sk-ant-[A-Za-z0-9_-]{20,}$ ]]; then
  echo "Key không đúng định dạng (phải bắt đầu bằng sk-ant-). Không thay đổi gì." >&2
  exit 1
fi

# 3) Sao lưu rồi ghi key (giữ nguyên quyền và chủ sở hữu file).
if [[ -f "$env_file" ]]; then
  backup="$env_file.bak-$(date +%Y%m%d%H%M%S)"
  cp -p "$env_file" "$backup"
  chmod 600 "$backup"
  echo "Đã sao lưu: $backup"
  tmp="$(mktemp "$(dirname "$env_file")/.env.tmp.XXXXXX")"
  grep -v '^ANTHROPIC_API_KEY=' "$env_file" > "$tmp" || true
  printf 'ANTHROPIC_API_KEY=%s\n' "$key" >> "$tmp"
  chown --reference="$env_file" "$tmp"
  chmod --reference="$env_file" "$tmp"
  mv -f "$tmp" "$env_file"
else
  install -m 640 -o root -g "$(id -gn thoidai-work 2>/dev/null || echo root)" /dev/null "$env_file"
  printf 'ANTHROPIC_API_KEY=%s\n' "$key" >> "$env_file"
fi
unset key
echo "Đã ghi ANTHROPIC_API_KEY."

# 4) Khởi động lại và kiểm tra.
systemctl restart "$SERVICE"
for _ in $(seq 1 30); do
  if curl -fsS -o /dev/null "$HEALTH_URL"; then
    echo "Xong. $SERVICE đã chạy lại bình thường. Mở mục Trợ lý AI để thử."
    exit 0
  fi
  sleep 2
done
echo "Cảnh báo: $SERVICE chưa phản hồi sau 60 giây. Xem log: journalctl -u $SERVICE -n 50" >&2
exit 1
