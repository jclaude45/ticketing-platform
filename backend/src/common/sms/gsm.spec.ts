import { isGsm, smsSegments, toGsm } from './gsm';

describe('SMS in the GSM alphabet', () => {
  it('keeps the accents the alphabet has, replaces the others', () => {
    expect(toGsm('Ne le donnez à personne, même à ZAYA.')).toBe('Ne le donnez à personne, meme à ZAYA.');
    expect(toGsm('Départ dimanche à 06:30 — retrait 10 h – 18 h, « porte 4 » …')).toBe('Départ dimanche à 06:30 - retrait 10 h - 18 h, "porte 4" ...');
    expect(toGsm('L’inscription comprend : médaille, t-shirt. Ça commence en août ! Œuvre')).toBe("L'inscription comprend : médaille, t-shirt. Ça commence en aout ! OEuvre");
    expect(toGsm('Mbɔ́tɛ ŋgɔ́ 🎉 n° 3')).toBe('Mbote nggo no 3');
    expect(toGsm('10 h – 18 h')).toBe('10 h - 18 h');
  });

  it('the message type to runners, filled, stays in the alphabet: 3 SMS instead of 6', () => {
    const filled = toGsm(
      'Bonjour Grâce, votre inscription à Marathon de Kinshasa est confirmée : Semi-marathon, dossard 2045, départ dimanche 13 juin à 05:30. ' +
      "L'inscription comprend : médaille, puce de chronométrage, t-shirt, ravitaillements. Retrait du dossard : Stade des Martyrs, porte 4, Vendredi 11 et samedi 12 juin, 10 h – 18 h. " +
      'Infos : https://zaya.live/r/3f2b9c1e0d4a4b6c8e7f1a2b3c4d5e6faaaaaaaaaaaa',
    );
    expect(isGsm(filled)).toBe(true);
    expect(smsSegments(filled)).toBe(3);
    expect(smsSegments(filled.replace('-', '–'))).toBe(6);
  });

  it('counts parts as the operators do', () => {
    expect(smsSegments('a'.repeat(160))).toBe(1);
    expect(smsSegments('a'.repeat(161))).toBe(2);
    expect(smsSegments('€'.repeat(80))).toBe(1);
    expect(smsSegments('ê'.repeat(70))).toBe(1);
    expect(smsSegments('ê'.repeat(71))).toBe(2);
  });
});

describe('Elongo refusals', () => {
  const { SmsService } = jest.requireActual('./sms.service');
  const config: any = { get: (k: string) => ({ 'sms.key': 'k', 'sms.url': 'https://sms.example' } as Record<string, string>)[k] };
  const answer = (status: number, body: any) => ({ ok: status < 300, status, json: async () => body });

  it('tells the provider out of stock apart from this account out of credits', async () => {
    const service = new SmsService(config);
    const fetchMock = jest.fn();
    global.fetch = fetchMock as any;
    fetchMock.mockResolvedValueOnce(answer(200, { data: { access_token: 't' } }))
      .mockResolvedValueOnce(answer(400, { success: false, type: 'provider', message: 'Stock SMS du fournisseur insuffisant. Contactez ElongoCrea.' }));
    await expect(service.send('+243891234567', 'Bonjour')).rejects.toThrow('n’a plus de stock chez son opérateur');
    fetchMock.mockResolvedValueOnce(answer(400, { success: false, type: 'account', message: 'Solde insuffisant' }));
    await expect(service.send('+243891234567', 'Bonjour')).rejects.toThrow('Crédits SMS épuisés sur le compte Elongo');
  });
});
