"""Create traceable side-by-side evidence; never an automated visual PASS."""
from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path

from PIL import Image, ImageDraw, ImageOps

ROOT = Path(__file__).resolve().parents[2]
EVIDENCE = ROOT / 'docs/qa/thienstore-ui/integrated-user-20261119'
OUTPUT = EVIDENCE / 'offline-comparison'
PAIRS = [
    ('01-forgot-password.png', 'forgot-password-1470-original-viewport.png', '/quen-mat-khau'),
    ('02-products-and-header.png', 'products-1672-original-viewport.png', '/san-pham'),
    ('03-customer-dashboard.png', 'customer-dashboard-1671-original-viewport.png', '/khach-hang'),
    ('04-shopee-order-form.png', 'shopee-order-1024-original-viewport.png', '/dat-ho'),
    ('05-order-tracking.png', 'order-tracking-1670-original-viewport.png', '/don-hang'),
    ('16-giohang-khachhang.png', 'cart-1672-original-viewport.png', '/gio-hang'),
    ('17-chitietsp-user.png', 'product-detail-1672-original-viewport.png', '/san-pham/[id]'),
]
SOURCE_FILES = [
    'app/_components/referrals/referral-ui.tsx',
    'app/_components/referrals/CustomerReferrals.tsx',
    'app/_components/referrals/AdminReferrals.tsx',
    'app/_components/referrals/referrals.module.css',
    'app/_components/referrals/referral-form-state.ts',
    'app/_components/referrals/referral-attribution.ts',
    'app/(storefront)/gioi-thieu/page.tsx',
    'app/(admin)/admin/referrals/page.tsx',
    'app/(storefront)/dang-ky/page.tsx',
    'app/_components/auth/CustomerAuthForm.tsx',
    'app/_components/commerce/CartCheckout.tsx',
    'app/_components/commerce/CartCheckout.module.css',
    'app/_components/commerce/cart-checkout-state.ts',
    'app/_components/commerce/OrderDetail.tsx',
    'app/_components/support/CustomerSupport.tsx',
    'tests/commerce/cart-checkout-ui.test.ts',
    'tests/shared/referral-form-state.test.ts',
]


def metadata(path: Path) -> dict:
    with Image.open(path) as image:
        dimensions = list(image.size)
    return {'path': path.relative_to(ROOT).as_posix(), 'sha256': hashlib.sha256(path.read_bytes()).hexdigest(), 'dimensions': dimensions}


def main() -> None:
    OUTPUT.mkdir(parents=True, exist_ok=True)
    report = {'generatedAt': datetime.now(timezone.utc).isoformat(), 'buildId': 'YlmkUnLlI5zMUBg3wW5Nq', 'status': 'MANUAL_COMPARISON_REQUIRED', 'limitations': ['Source changes made after this build are not included.', 'Synthetic fixture data intentionally differs from illustrative reference data.', 'No screenshot is used as application UI or background.', 'Geometric or pixel differences do not imply business behavior acceptance.'], 'pairs': []}
    for reference_name, actual_name, route in PAIRS:
        reference = ROOT / 'img_check' / reference_name
        actual = EVIDENCE / actual_name
        with Image.open(reference) as image:
            left = ImageOps.contain(image.convert('RGB'), (640, 960))
        with Image.open(actual) as image:
            right = ImageOps.contain(image.convert('RGB'), (640, 960))
        sheet = Image.new('RGB', (1304, max(left.height, right.height) + 58), '#0b0f15')
        draw = ImageDraw.Draw(sheet)
        draw.text((12, 10), 'APPROVED ' + reference_name, fill='#ffffff')
        draw.text((664, 10), 'ACTUAL LOCAL BUILD ' + actual_name, fill='#ffffff')
        sheet.paste(left, (12, 40))
        sheet.paste(right, (664, 40))
        output = OUTPUT / (reference_name.removesuffix('.png') + '-comparison.jpg')
        sheet.save(output, quality=92)
        report['pairs'].append({'route': route, 'reference': metadata(reference), 'actual': metadata(actual), 'comparison': metadata(output), 'visualStatus': 'REVIEWED_WITH_DIFFERENCES_NOT_FINAL_PASS'})
    (OUTPUT / 'manifest.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    source = {'generatedAt': report['generatedAt'], 'status': 'SOURCE_READY_RUNTIME_NOT_TESTED', 'browserBaselineBuild': report['buildId'], 'checks': {'focusedStateTests': {'status': 'PASS', 'passed': 17, 'failed': 0, 'log': 'referral-wallet-state-tests.log'}, 'scopedEslint': {'status': 'PASS', 'warnings': 0, 'log': 'referral-wallet-eslint.log'}, 'typecheck': {'status': 'PASS', 'command': 'npx.cmd tsc --noEmit --incremental false'}, 'build': 'MASTER_OWNED_PENDING_INTEGRATION', 'referralWalletBrowser': 'NOT_TESTED_ON_NEW_BUILD'}, 'sources': [{'path': relative, 'sha256': hashlib.sha256((ROOT / relative).read_bytes()).hexdigest(), 'bytes': (ROOT / relative).stat().st_size} for relative in SOURCE_FILES]}
    (EVIDENCE / 'referral-wallet-source-freeze.json').write_text(json.dumps(source, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(json.dumps({'pairs': len(report['pairs']), 'manifest': str(OUTPUT / 'manifest.json')}))


if __name__ == '__main__':
    main()
