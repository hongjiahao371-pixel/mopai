"""上传墨排部署包到 NAS（极空间 Z4Pro+）。用法：set NAS_PASSWORD=xxx && python deploy/upload-to-nas.py"""
import paramiko, os, posixpath

HOST = os.environ.get('NAS_HOST', '192.168.x.x')
PORT = int(os.environ.get('NAS_PORT', '10000'))
USER = os.environ.get('NAS_USER', 'your-nas-user')
PWD = os.environ.get('NAS_PASSWORD', '')
if not PWD:
    raise SystemExit('请先设置环境变量 NAS_HOST / NAS_USER / NAS_PASSWORD')
REMOTE = os.environ.get('NAS_DEPLOY_DIR', '/tmp/zfsv3/sata11/<你的用户名>/data/docker/mopai')
BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # md2wechat/
LOCAL_DIST = os.path.join(BASE, 'dist')
LOCAL_DEPLOY = os.path.join(BASE, 'deploy')

c = paramiko.SSHClient()
c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
c.connect(HOST, port=PORT, username=USER, password=PWD, timeout=10)


def run(cmd, t=30):
    _, out, err = c.exec_command(cmd, timeout=t)
    return (out.read() + err.read()).decode('utf-8', 'replace').strip()


print(run("echo '%s' | sudo -S sh -c 'mkdir -p %s && chown -R %s: %s' 2>&1 | grep -v password" % (PWD, REMOTE, USER, REMOTE)))

sftp = c.open_sftp()


def mkdir_p(path):
    cur = ''
    for p in path.strip('/').split('/'):
        cur += '/' + p
        try:
            sftp.mkdir(cur)
        except IOError:
            pass


def upload(local, remote):
    mkdir_p(posixpath.dirname(remote))
    sftp.put(local, remote)


count = 0
# 先清空远程 dist/，避免旧资产（带 hash 的 JS/CSS）残留进镜像
run("rm -rf '%s'/dist/* 2>/dev/null" % REMOTE)
for root, _, files in os.walk(LOCAL_DIST):
    for f in files:
        lp = os.path.join(root, f)
        rel = os.path.relpath(lp, LOCAL_DIST).replace(os.sep, '/')
        upload(lp, REMOTE + '/dist/' + rel)
        count += 1
for root, _, files in os.walk(os.path.join(BASE, 'server')):
    for f in files:
        lp = os.path.join(root, f)
        rel = os.path.relpath(lp, BASE).replace(os.sep, '/')
        upload(lp, REMOTE + '/' + rel)
        count += 1
upload(os.path.join(BASE, 'docker-entrypoint.sh'), REMOTE + '/docker-entrypoint.sh')
count += 1
for f in ['Dockerfile', 'nginx.conf', 'docker-compose.yml', '.dockerignore']:
    upload(os.path.join(LOCAL_DEPLOY, f), REMOTE + '/' + f)
    count += 1
sftp.close()
print('uploaded %d files' % count)
print(run('ls -la %s %s/dist' % (REMOTE, REMOTE)))
print('port 8310:', run("ss -tln | grep ':8310 ' || echo FREE"))
c.close()
