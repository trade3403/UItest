from pathlib import Path
from playwright.sync_api import sync_playwright, expect

BASE = 'http://127.0.0.1:4173/#'
ROUTES = [
    ('search', '/pages/chat-directory?mode=search'),
    ('settings', '/pages/chat-tools?mode=settings'),
    ('picker', '/pages/chat-tools?mode=picker'),
    ('image', '/pages/chat-tools?mode=image'),
    ('file', '/pages/chat-tools?mode=file'),
    ('forward', '/pages/chat-tools?mode=forward'),
    ('media', '/pages/chat-tools?mode=media'),
]
WIDTHS = [320, 375, 390, 414, 768]
OUT = Path(__file__).parents[1] / 'evidence/chat-tools/runtime'
OUT.mkdir(parents=True, exist_ok=True)
report = []
with sync_playwright() as p:
    browser = p.chromium.launch()
    page = browser.new_page(viewport={'width': 390, 'height': 844}, device_scale_factor=3)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    for name, route in ROUTES:
        for width in WIDTHS:
            page.set_viewport_size({'width': width, 'height': 844})
            page.goto(BASE + route, wait_until='networkidle')
            if name == 'search':
                expect(page.locator('.message-search')).to_be_visible()
            else:
                expect(page.locator('[data-tool]')).to_have_attribute('data-tool', name)
            dimensions = page.evaluate('({viewport: innerWidth, document: document.documentElement.scrollWidth, body: document.body.scrollWidth})')
            assert dimensions['document'] <= width and dimensions['body'] <= width, f'{name} overflows at {width}px: {dimensions}'
            report.append({'route': name, 'width': width, **dimensions})
        page.set_viewport_size({'width': 390, 'height': 844})
        page.goto(BASE + route, wait_until='networkidle')
        page.screenshot(path=str(OUT / f'{name}-390x844@3x.png'))
    # Search categories and recent searches remain interactive.
    page.goto(BASE + ROUTES[0][1], wait_until='networkidle')
    page.get_by_text('聊天记录', exact=True).click()
    expect(page.get_by_text('搜索结果', exact=True)).to_be_visible()
    # Settings -> media -> file route keeps existing route behavior.
    page.goto(BASE + ROUTES[1][1], wait_until='networkidle')
    page.get_by_text('查看聊天文件', exact=True).click()
    expect(page.locator('[data-tool]')).to_have_attribute('data-tool', 'media')
    page.get_by_text('产品方案_v3.2.pdf', exact=True).click()
    expect(page.locator('[data-tool]')).to_have_attribute('data-tool', 'file')
    # Picker -> image preview -> forwarding preserves the original controls.
    page.goto(BASE + ROUTES[2][1], wait_until='networkidle')
    page.get_by_role('button', name='照片 2').click()
    expect(page.get_by_text('已选择 3 张 · 支持多选')).to_be_visible()
    page.get_by_role('button', name='预览 (3)').click()
    expect(page.locator('[data-tool]')).to_have_attribute('data-tool', 'image')
    page.get_by_role('button', name='转发').click()
    expect(page.locator('[data-tool]')).to_have_attribute('data-tool', 'forward')
    assert not errors, f'Browser page errors: {errors}'
    browser.close()
(OUT / 'layout-check.json').write_text(__import__('json').dumps({'widths': WIDTHS, 'routes': report, 'browserErrors': errors}, ensure_ascii=False, indent=2))
print(f'PASS: {len(ROUTES)} routes, {len(report)} responsive checks, 3 interaction paths, 0 browser errors')
