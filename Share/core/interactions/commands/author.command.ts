import {
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
} from 'discord.js';
import { Command } from '@core/structure/command.structure';

export default Command({
  data: new SlashCommandBuilder()
    .setName('author')
    .setDescription('Информация о создателе ядра бота'),

  async execute(interaction) {
    const embed = new EmbedBuilder()
      .setColor('#2b2d31')
      .setTitle('⚙️ RSB-Bots Core')
      .setAuthor({
        name: 'Made with ❤️ by Heysh1n',
        iconURL: interaction.client.user?.displayAvatarURL(),
        url: 'https://discord.com/users/995737379417640961',
      })
      .setDescription(
        'Этот бот работает на базе архитектуры **RSB-Bots**, разработанной **Heysh1n**.\n\nОригинальный исходный код, AI-модули и системы защиты написаны с нуля. Плагиат не одобряется.'
      )
      .addFields({
        name: 'Авторское право',
        value:
          '> Навсякий случай скажу, если ты подумал что украл код, то ты ошибаешься. Я написал его с нуля, и если ты хочешь что-то позаимствовать, то пожалуйста, укажи меня как автора. Спасибо за понимание.',
        inline: false,
      })
      .setFooter({
        text: 'RSB Architecture',
        iconURL: interaction.client.user?.displayAvatarURL(),
      });

    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setLabel('Guns.lol')
        .setStyle(ButtonStyle.Link)
        .setURL('https://guns.lol/hs1n'),
      new ButtonBuilder()
        .setLabel('GitHub')
        .setStyle(ButtonStyle.Link)
        .setURL('https://github.com/Heysh1n'),
      new ButtonBuilder()
        .setLabel('LinkedIn')
        .setStyle(ButtonStyle.Link)
        .setURL('https://www.linkedin.com/in/deniz-basat/')
    );

    await interaction.reply({ embeds: [embed], components: [row], flags: MessageFlags.Ephemeral });
  },
});
