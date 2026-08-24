const PREFIX = 'MOPAI_ARTICLE_V1\n'
const collectButton = document.querySelector('#collect')
const status = document.querySelector('#status')

function setStatus(message, kind = '') {
  status.textContent = message
  status.className = kind
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const input = document.createElement('textarea')
    input.value = text
    input.style.position = 'fixed'
    input.style.left = '-10000px'
    document.body.appendChild(input)
    input.select()
    const copied = document.execCommand('copy')
    input.remove()
    return copied
  }
}

collectButton.addEventListener('click', async () => {
  collectButton.disabled = true
  setStatus('正在读取文章排版…')
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
    if (!tab?.id || !tab.url?.startsWith('https://mp.weixin.qq.com/')) {
      throw new Error('当前页面不是微信公众号文章')
    }
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['extract.js'],
    })
    const article = results[0]?.result
    if (!article?.ok) throw new Error('没有找到文章正文，文章可能已失效或需要登录')
    if (!(await copyText(PREFIX + JSON.stringify(article)))) throw new Error('复制采集结果失败')
    setStatus('采集完成，请回到墨排点击“导入采集结果”', 'success')
  } catch (error) {
    setStatus(error instanceof Error ? error.message : '采集失败，请重新打开文章后重试', 'error')
  } finally {
    collectButton.disabled = false
  }
})
