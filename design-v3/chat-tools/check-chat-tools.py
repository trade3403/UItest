from pathlib import Path
import json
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
errors = []
with sync_playwright() as p:
    browser = p.chromium.launch()

    # Use a fresh H5 document for each deep link so the route's onLoad query is
    # initialized from the URL, rather than inheriting another mode's component state.
    for name, route in ROUTES:
        page = browser.new_page(viewport={'width': 320, 'height': 844}, device_scale_factor=3)
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.goto(BASE + route, wait_until='networkidle')
        for width in WIDTHS:
            page.set_viewport_size({'width': width, 'height': 844})
            if name == 'search':
                expect(page.locator('.message-search')).to_be_visible()
            else:
                expect(page.locator('[data-tool]')).to_have_attribute('data-tool', name)
            dimensions = page.evaluate('({viewport: innerWidth, document: document.documentElement.scrollWidth, body: document.body.scrollWidth})')
            assert dimensions['document'] <= width and dimensions['body'] <= width, f'{name} overflows at {width}px: {dimensions}'
            report.append({'route': name, 'width': width, **dimensions})
        page.set_viewport_size({'width': 390, 'height': 844})
        page.screenshot(path=str(OUT / f'{name}-390x844@3x.png'))
        page.close()

    # Search categories and recent searches remain interactive.
    search = browser.new_page(viewport={'width': 390, 'height': 844}, device_scale_factor=3)
    search.on('pageerror', lambda error: errors.append(str(error)))
    search.goto(BASE + ROUTES[0][1], wait_until='networkidle')
    search.locator('.categories uni-button').first.click()
    expect(search.locator('.search input')).to_have_value('聊天记录')
    search.close()

    # Settings -> media -> file route keeps existing route behavior.
    settings = browser.new_page(viewport={'width': 390, 'height': 844}, device_scale_factor=3)
    settings.on('pageerror', lambda error: errors.append(str(error)))
    settings.goto(BASE + ROUTES[1][1], wait_until='networkidle')
    settings.locator('.tool-row').filter(has_text='查看聊天文件').click()
    expect(settings.locator('[data-tool]')).to_have_attribute('data-tool', 'media')
    settings.locator('.tool-row').filter(has_text='产品方案_v3.2.pdf').click()
    expect(settings.locator('[data-tool]')).to_have_attribute('data-tool', 'file')
    settings.close()

    # Picker -> image preview -> forwarding preserves the original controls.
    picker = browser.new_page(viewport={'width': 390, 'height': 844}, device_scale_factor=3)
    picker.on('pageerror', lambda error: errors.append(str(error)))
    picker.goto(BASE + ROUTES[2][1], wait_until='networkidle')
    photo = picker.locator('.gallery uni-button').nth(1)
    photo.click()
    expect(photo).to_have_attribute('aria-pressed', 'true')
    expect(picker.get_by_text('已选择 3 张 · 支持多选')).to_be_visible()
    picker.locator('.picker-footer .soft').click()
    expect(picker.locator('[data-tool]')).to_have_attribute('data-tool', 'image')
    picker.locator('.image-actions uni-button[aria-label="转发"]').click()
    expect(picker.locator('[data-tool]')).to_have_attribute('data-tool', 'forward')
    picker.close()

    assert not errors, f'Browser page errors: {errors}'
    browser.close()
(OUT / 'layout-check.json').write_text(json.dumps({'widths': WIDTHS, 'routes': report, 'browserErrors': errors}, ensure_ascii=False, indent=2))
print(f'PASS: {len(ROUTES)} routes, {len(report)} responsive checks, 3 interaction paths, 0 browser errors')
