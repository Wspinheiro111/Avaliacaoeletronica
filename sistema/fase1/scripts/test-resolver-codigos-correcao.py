import copy,runpy,unittest
from pathlib import Path
resolver=runpy.run_path(str(Path(__file__).with_name('resolver-codigos-correcao.py')))['resolver']
class TestResolver(unittest.TestCase):
    def setUp(self):
        self.cat={'Dança':{'correcao':[{'item':'Figura','pesos':[]},{'item':'Outros','pesos':[]},{'item':'Existente','pesos':[.3]}],'harmonia':[{'item':'Outro','pesos':[]}],'interpretacao':['x']*9}}
        self.rows={'aba':{5:{'B':'Dança'},9:{'B':'Figura','X':'Z','Y':'S','AG':'G2'},10:{'B':'Existente','X':'Z','Y':.05,'AG':.6},11:{'B':'Outros','X':'Z'},18:{'U':'Peso','Y':.05,'AG':.6}}}
    def test_resolve_only_proven_codes(self):
        before=copy.deepcopy(self.cat);out,changes,pending=resolver(self.cat,self.rows)
        self.assertEqual(out['Dança']['correcao'][0]['pesos'],[.05,.6]);self.assertEqual(len(changes),1);self.assertEqual(len(pending),1);self.assertEqual(changes[0]['evidencias'][1]['celula_peso'],'AG18');self.assertEqual(self.cat,before);self.assertEqual(out['Dança']['harmonia'],before['Dança']['harmonia']);self.assertEqual(out['Dança']['correcao'][2],before['Dança']['correcao'][2])
    def test_reject_wrong_column(self):
        self.rows['aba'][9]['AG']='G1';self.assertEqual(resolver(self.cat,self.rows)[1],[])
    def test_reject_ambiguous_sheet(self):
        self.rows['aba2']=copy.deepcopy(self.rows['aba']);self.assertEqual(resolver(self.cat,self.rows)[1],[])
    def test_reject_ambiguous_legend(self):
        self.rows['aba'][20]=copy.deepcopy(self.rows['aba'][18]);self.assertEqual(resolver(self.cat,self.rows)[1],[])
    def test_reject_conflicting_numeric_row(self):
        self.rows['aba'][10]['AG']=.5;self.assertEqual(resolver(self.cat,self.rows)[1],[])
    def test_reject_partially_conflicting_numeric_rows(self):
        self.rows['aba'][12]={'B':'Outro critério','X':'Z','Y':.05,'AG':.5};self.assertEqual(resolver(self.cat,self.rows)[1],[])
    def test_reject_mixed_codes_and_numbers(self):
        self.rows['aba'][9]['Y']=.05;self.assertEqual(resolver(self.cat,self.rows)[1],[])
    def test_reject_duplicate_criterion(self):
        self.rows['aba'][12]=copy.deepcopy(self.rows['aba'][9]);self.assertEqual(resolver(self.cat,self.rows)[1],[])
if __name__=='__main__':unittest.main()
