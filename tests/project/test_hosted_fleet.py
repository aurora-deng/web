"""Offline transaction tests: package installation and network are always replaced."""
import hashlib
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT/'scripts/project'))
import hosted_fleet as fleet


class HostedFleet(unittest.TestCase):
    def plan(self, name='libgrpc++-dev', version=fleet.GRPC_VERSION, old=''):
        return f'Inst {name} '+(f'[{old}] ' if old else '')+f'({version} Ubuntu:24.04/noble [amd64])\n'

    def metadata(self, **overrides):
        fields = {'Package':'libgrpc++-dev','Version':fleet.GRPC_VERSION,'Architecture':'amd64',
                  'SHA256':hashlib.sha256(b'fixture archive').hexdigest(),'Size':'15','Installed-Size':'2'}
        fields.update(overrides)
        return '\n'.join(key+': '+value for key,value in fields.items())+'\n'

    def test_removal_unreviewed_drift_and_foreign_architecture_are_refused(self):
        for value in ('Remv fixture [1.0]\n',self.plan('unreviewed'),self.plan(version='1.52.0'),
                      self.plan().replace('libgrpc++-dev','libgrpc++-dev:i386'),
                      self.plan('libssl-dev','3.0.0',old='2.0.0'),self.plan()+self.plan(),
                      'Inst invalid\n'):
            with self.subTest(plan=value),self.assertRaises(ValueError):
                fleet.reviewed_changes(value)

    def test_reviewed_primary_and_required_new_transitives_are_accepted(self):
        self.assertEqual(fleet.reviewed_changes(self.plan()),[{'package':'libgrpc++-dev','version':fleet.GRPC_VERSION}])
        self.assertEqual(fleet.reviewed_changes(self.plan('libre2-dev','20230301-3build1')),
                         [{'package':'libre2-dev','version':'20230301-3build1'}])
        self.assertEqual(fleet.reviewed_changes('Reading package lists...\n0 upgraded, 0 newly installed.'),[])

    def test_metadata_requires_unique_identity_architecture_sizes_and_digest(self):
        for change in ({'Architecture':'i386'},{'Version':'different'},{'Size':'-1'},
                       {'Installed-Size':'0'},{'SHA256':'invalid'},{'Size':str(fleet.ARCHIVE_LIMIT+1)},
                       {'Installed-Size':str(fleet.INSTALL_LIMIT//1024+1)}):
            with self.subTest(change=change),self.assertRaises(ValueError):
                fleet.package_metadata(self.metadata(**change),'libgrpc++-dev',fleet.GRPC_VERSION)
        with self.assertRaises(ValueError):
            fleet.package_metadata(self.metadata()+'\n'+self.metadata(SHA256='f'*64),'libgrpc++-dev',fleet.GRPC_VERSION)
        self.assertEqual(fleet.package_metadata(self.metadata(),'libgrpc++-dev',fleet.GRPC_VERSION)['installedBytes'],2048)

    def test_cumulative_download_and_install_budgets_are_enforced(self):
        self.assertEqual(fleet.budget([]),{'archiveBytes':0,'installedBytesUpperBound':0})
        for row in ({'bytes':fleet.ARCHIVE_LIMIT//2+1,'installedBytes':1},
                    {'bytes':1,'installedBytes':fleet.INSTALL_LIMIT//2+1}):
            with self.subTest(row=row),self.assertRaises(ValueError):fleet.budget([row,row])

    def test_local_and_self_hosted_installation_never_execute_a_command(self):
        for system,env in [('win32',{}),('linux',{'GITHUB_ACTIONS':'true','RUNNER_ENVIRONMENT':'self-hosted'})]:
            with patch.object(fleet.sys,'platform',system),patch.dict(fleet.os.environ,env,clear=True):
                with patch.object(fleet.subprocess,'run') as command:
                    with self.assertRaisesRegex(RuntimeError,'ephemeral'):fleet.provision(run=command)
                    command.assert_not_called()

    def provision_fixture(self, plan_drift=False, corrupt=False, bad_installed=False, insufficient=False):
        temporary = tempfile.TemporaryDirectory(dir=ROOT/'build-function3/hosted-fleet-unit')
        self.addCleanup(temporary.cleanup)
        root = Path(temporary.name);env_file=root/'job-env';calls=[];simulations=0
        def fake(args,**kwargs):
            nonlocal simulations
            calls.append(args)
            if args[0]=='apt-get' and 'update' in args:return subprocess.CompletedProcess(args,0,'','')
            if '--simulate' in args:
                simulations+=1
                plan = self.plan() if not plan_drift or simulations==1 else self.plan('libgrpc-dev')
                return subprocess.CompletedProcess(args,0,plan,'')
            if args[0]=='apt-cache':return subprocess.CompletedProcess(args,0,self.metadata(),'')
            if '--download-only' in args:
                (root/'build-function3/approved-fleet-apt/archives/fixture.deb').write_bytes(b'bad' if corrupt else b'fixture archive')
                return subprocess.CompletedProcess(args,0,'','')
            if '--no-download' in args:return subprocess.CompletedProcess(args,0,'','')
            if args[0]=='dpkg-query':
                version = 'wrong' if bad_installed else fleet.PINS[args[-1]]
                return subprocess.CompletedProcess(args,0,'installed\t'+version,'')
            raise AssertionError('Unexpected command')
        class Space:
            free = fleet.DISK_LIMIT-1 if insufficient else fleet.DISK_LIMIT*3
        self.addCleanup(patch.stopall)
        patch.object(fleet,'ROOT',root).start()
        patch.object(fleet.sys,'platform','linux').start()
        patch.object(fleet.platform,'machine',return_value='x86_64').start()
        patch.dict(fleet.os.environ,{'GITHUB_ACTIONS':'true','RUNNER_ENVIRONMENT':'github-hosted','GITHUB_ENV':str(env_file)},clear=True).start()
        patch.object(Path,'read_text',return_value='ID=ubuntu\nVERSION_ID="24.04"\n').start()
        patch.object(Path,'is_file',return_value=True).start()
        patch.object(fleet.shutil,'disk_usage',return_value=Space()).start()
        patch.object(fleet.subprocess,'run',side_effect=AssertionError('Real command forbidden')).start()
        return fake,calls,env_file

    @classmethod
    def setUpClass(cls):
        (ROOT/'build-function3/hosted-fleet-unit').mkdir(parents=True,exist_ok=True)

    def test_complete_plan_is_pinned_download_verified_and_installed_without_download(self):
        fake,calls,env=self.provision_fixture()
        result=fleet.provision(run=fake)
        self.assertEqual(result['archiveBytes'],15)
        self.assertTrue(env.exists())
        download=next(c for c in calls if '--download-only' in c)
        install=next(c for c in calls if '--no-download' in c)
        self.assertTrue(all(name+'='+version in install for name,version in fleet.PINS.items()))
        for args in (download,install):
            self.assertIn('--no-remove',args)
            self.assertIn('Acquire::AllowInsecureRepositories=false',args)
            self.assertIn('APT::Get::AllowUnauthenticated=false',args)
        self.assertEqual(sum('--simulate' in c for c in calls),3)

    def test_plan_drift_stops_before_download_or_install(self):
        fake,calls,_=self.provision_fixture(plan_drift=True)
        with self.assertRaisesRegex(RuntimeError,'changed'):fleet.provision(run=fake)
        self.assertFalse(any(c[0]=='sudo' for c in calls))

    def test_bad_archive_stops_before_install(self):
        fake,calls,_=self.provision_fixture(corrupt=True)
        with self.assertRaisesRegex(ValueError,'archives differ'):fleet.provision(run=fake)
        self.assertFalse(any('--no-download' in c for c in calls))

    def test_incorrect_installed_version_never_reports_completion(self):
        fake,_,_=self.provision_fixture(bad_installed=True)
        with self.assertRaisesRegex(RuntimeError,'Installed Fleet dependency'):fleet.provision(run=fake)

    def test_low_disk_stops_before_index_download(self):
        fake,calls,_=self.provision_fixture(insufficient=True)
        with self.assertRaisesRegex(RuntimeError,'8 GiB'):fleet.provision(run=fake)
        self.assertEqual(calls,[])


if __name__=='__main__':unittest.main()
