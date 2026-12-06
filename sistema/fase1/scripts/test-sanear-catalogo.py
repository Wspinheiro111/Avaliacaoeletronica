import json,runpy,unittest
from pathlib import Path
m=runpy.run_path(str(Path(__file__).with_name('sanear-catalogo.py')));sanear=m['sanear']
class Sanear(unittest.TestCase):
    def fixture(self):
        cat={'Dança':{'correcao':[{'item':'Figura','pesos':[.1]},{'item':'Quantidade de itens','pesos':[]}],'harmonia':[{'item':'Outros','pesos':[]}],'interpretacao':['x']*9}}
        rows={'sheet1':{5:{'B':'Dança'},19:{'U':'Quantidade de itens'}}}
        return cat,rows
    def test_remove_only_proven(self):
        cat,rows=self.fixture();raw=json.dumps(cat).encode();out,report=sanear(raw,rows,'hash');new=json.loads(out);self.assertEqual(new['Dança']['correcao'],cat['Dança']['correcao'][:1]);self.assertEqual(new['Dança']['harmonia'],cat['Dança']['harmonia']);self.assertEqual(len(report['sem_pesos']),1);self.assertEqual(report['removidos'][0]['celula'],'U19');self.assertEqual(len(json.loads(raw)['Dança']['correcao']),2)
    def test_reject_ambiguous(self):
        cat,rows=self.fixture();rows['sheet1'][19]['B']='Quantidade de itens';self.assertRaises(ValueError,sanear,json.dumps(cat).encode(),rows,'hash')
    def test_reject_missing_source(self):
        cat,rows=self.fixture();self.assertRaises(ValueError,sanear,json.dumps(cat).encode(),{},'hash')
    def test_reject_weighted_footer(self):
        cat,rows=self.fixture();cat['Dança']['correcao'][1]['pesos']=[.1];self.assertRaises(ValueError,sanear,json.dumps(cat).encode(),rows,'hash')
if __name__=='__main__':unittest.main()
