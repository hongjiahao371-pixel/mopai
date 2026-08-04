"""在 NAS 上构建镜像并启动容器。用法：set NAS_PASSWORD=xxx && python deploy/build-and-run.py"""
import paramiko, os

HOST = os.environ.get('NAS_HOST', '192.168.x.x')
PORT = int(os.environ.get('NAS_PORT', '10000'))
USER = os.environ.get('NAS_USER', 'your-nas-user')
PWD = os.environ.get('NAS_PASSWORD', '')
if not PWD:
    raise SystemExit('请先设置环境变量 NAS_HOST / NAS_USER / NAS_PASSWORD')
REMOTE = os.environ.get('NAS_DEPLOY_DIR', '/tmp/zfsv3/sata11/<你的用户名>/data/docker/mopai')

c = paramiko.SSHClient()
c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
c.connect(HOST, port=PORT, username=USER, password=PWD, timeout=10)


def run(cmd, t=600):
    _, out, err = c.exec_command(cmd, timeout=t)
    return (out.read() + err.read()).decode('utf-8', 'replace').strip()


SUDO = "echo '%s' | sudo -S sh -c %%s 2>&1 | grep -v 'password'" % PWD

print('=== docker build ===')
print(run(SUDO % "'cd %s && docker build -t mopai:latest .'" % REMOTE, t=600))

print('=== 清理旧容器（如有）===')
print(run(SUDO % "'docker rm -f mopai 2>/dev/null || true'"))

print('=== 启动容器 ===')
print(run(SUDO % "'docker run -d --name mopai --restart unless-stopped -p 8310:80 mopai:latest'"))

print('=== 容器状态 ===')
print(run(SUDO % "'docker ps --filter name=mopai'"))

c.close()
