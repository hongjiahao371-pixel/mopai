"""在 NAS 上构建镜像并启动容器。用法：set NAS_PASSWORD=xxx && python deploy/build-and-run.py"""
import paramiko, os, shlex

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


def sudo(cmd, t=600):
    """密码走 stdin、-p '' 屏蔽 Password 提示，退出码即所执行命令的退出码（不经过 grep，避免掩盖失败）。"""
    full = "printf '%s\\n' %s | sudo -S -p '' sh -c %s" % (shlex.quote(PWD), shlex.quote(PWD), shlex.quote(cmd))
    _, out, err = c.exec_command(full, timeout=t)
    code = out.channel.recv_exit_status()
    return (out.read() + err.read()).decode('utf-8', 'replace').strip(), code


print('=== docker build ===')
# DOCKER_BUILDKIT=0：极空间 NAS 的 buildkit 曾被卡死的 buildx 操作搞成死锁，
# 走 buildx 的 docker build 会无限排队；legacy builder 秒级完成且功能等价
out, code = sudo('cd %s && DOCKER_BUILDKIT=0 docker build -t mopai:latest .' % REMOTE, t=600)
print(out)
if code != 0:
    raise SystemExit('docker build 失败（exit %d），已中止，未动现有容器' % code)

print('=== 清理旧容器（如有）===')
print(sudo('docker rm -f mopai 2>/dev/null || true')[0])

print('=== 启动容器 ===')
print(sudo('docker run -d --name mopai --restart unless-stopped -p 8310:80 mopai:latest')[0])

print('=== 容器状态 ===')
print(sudo('docker ps --filter name=mopai')[0])

c.close()
